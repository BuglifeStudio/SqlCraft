import { useEffect, useMemo, useRef, useState } from "react";
import {
  ArrowDown,
  ArrowUp,
  FileText,
  KeyRound,
  Loader2,
  Plus,
  Table2,
  Trash2,
  X,
} from "lucide-react";
import {
  escapeSqlLiteral,
  formatQualifiedTable,
  quoteIdentifier,
} from "../lib/sql-builder";
import { tauriApi } from "../lib/tauri-api";
import { useWorkbenchStore } from "../store/workbenchStore";
import type { ColumnInfo, ConnectionProfile } from "../types/database";

type ImportFormat = "txt" | "csv" | "json" | "xml";
type ImportMode =
  | "append"
  | "update"
  | "append-or-update"
  | "append-no-update"
  | "delete"
  | "copy";

interface FieldMapping {
  sourceCol: string;
  targetCol: string;
  enabled: boolean;
  isPrimaryKey: boolean;
}

interface ImportSourceItem {
  id: string;
  path: string;
  fileName: string;
  format: ImportFormat;
  encoding: string;
  delimiter: "TAB" | "," | ";" | "|" | " ";
  rawContent: string;
  headers: string[];
  rows: Array<Array<string | null>>;
  targetTable: string;
  mappings: FieldMapping[];
  targetColumns: ColumnInfo[];
}

interface ImportWizardModalProps {
  open: boolean;
  profile: ConnectionProfile;
  database: string;
  schema?: string | null;
  availableTables: string[];
  defaultTargetTable?: string;
  onClose: () => void;
}

const IMPORT_ENCODINGS = [
  { value: "auto", label: "Auto (BOM / UTF-8)" },
  { value: "utf-8", label: "65001 (UTF-8)" },
  { value: "utf-8-bom", label: "65001 (UTF-8 with BOM)" },
  { value: "big5", label: "950 (Chinese Traditional Big5)" },
  { value: "gbk", label: "936 (Chinese Simplified GBK)" },
  { value: "gb18030", label: "54936 (Chinese Simplified GB18030)" },
  { value: "shift_jis", label: "932 (Japanese Shift-JIS)" },
  { value: "euc-kr", label: "949 (Korean / EUC-KR)" },
  { value: "utf-16le", label: "1200 (UTF-16 LE)" },
  { value: "utf-16be", label: "1201 (UTF-16 BE)" },
  { value: "windows-1252", label: "1252 (Western European)" },
] as const;

function detectFormatFromPath(path: string): ImportFormat {
  const lower = path.toLowerCase();
  if (lower.endsWith(".csv")) return "csv";
  if (lower.endsWith(".json")) return "json";
  if (lower.endsWith(".xml")) return "xml";
  return "txt";
}

function getFileStem(fileName: string): string {
  const dotIdx = fileName.lastIndexOf(".");
  return dotIdx > 0 ? fileName.slice(0, dotIdx) : fileName;
}

function formatFormatLabel(fmt: ImportFormat): string {
  switch (fmt) {
    case "csv":
      return "CSV file";
    case "json":
      return "JSON file";
    case "xml":
      return "XML file";
    case "txt":
    default:
      return "Text file";
  }
}

function formatElapsedHundredths(ms: number): string {
  const totalSeconds = Math.floor(ms / 1000);
  const hh = String(Math.floor(totalSeconds / 3600)).padStart(2, "0");
  const mm = String(Math.floor((totalSeconds % 3600) / 60)).padStart(2, "0");
  const ss = String(totalSeconds % 60).padStart(2, "0");
  const cs = String(Math.floor((ms % 1000) / 10)).padStart(2, "0");
  return `${hh}:${mm}:${ss}.${cs}`;
}

/** RFC-4180 aware delimited parser for TXT / CSV */
function parseDelimitedText(
  content: string,
  delimiter: "TAB" | "," | ";" | "|" | " "
): { headers: string[]; rows: Array<Array<string | null>> } {
  const sep = delimiter === "TAB" ? "\t" : delimiter;
  const text = content.replace(/^\uFEFF/, "");
  const records: string[][] = [];
  let row: string[] = [];
  let field = "";
  let inQuotes = false;
  let quoteChar = '"';

  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i];
    const next = text[i + 1];

    if (inQuotes) {
      if (ch === quoteChar) {
        if (next === quoteChar) {
          field += quoteChar;
          i += 1;
        } else {
          inQuotes = false;
        }
      } else {
        field += ch;
      }
      continue;
    }

    if (field === "" && (ch === '"' || ch === "'")) {
      inQuotes = true;
      quoteChar = ch;
      continue;
    }

    if (ch === sep) {
      row.push(field);
      field = "";
      continue;
    }

    if (ch === "\r") {
      if (next === "\n") i += 1;
      row.push(field);
      field = "";
      if (row.length > 1 || row[0] !== "") {
        records.push(row);
      }
      row = [];
      continue;
    }

    if (ch === "\n") {
      row.push(field);
      field = "";
      if (row.length > 1 || row[0] !== "") {
        records.push(row);
      }
      row = [];
      continue;
    }

    field += ch;
  }

  if (field !== "" || row.length > 0) {
    row.push(field);
    if (row.length > 1 || row[0] !== "") {
      records.push(row);
    }
  }

  if (records.length === 0) return { headers: [], rows: [] };
  const headers = records[0].map((h) => h.trim());
  const rows = records.slice(1).map((r) => {
    const padded: Array<string | null> = [];
    for (let i = 0; i < headers.length; i += 1) {
      padded.push(i < r.length ? r[i] : null);
    }
    return padded;
  });
  return { headers, rows };
}

function parseJsonContent(
  content: string
): { headers: string[]; rows: Array<Array<string | null>> } {
  const parsed = JSON.parse(content.replace(/^\uFEFF/, ""));
  const list: unknown[] = Array.isArray(parsed)
    ? parsed
    : parsed && typeof parsed === "object" && Array.isArray((parsed as { RECORDS?: unknown[] }).RECORDS)
    ? (parsed as { RECORDS: unknown[] }).RECORDS
    : [];

  if (list.length === 0) return { headers: [], rows: [] };

  const headerSet = new Set<string>();
  for (const item of list) {
    if (item && typeof item === "object" && !Array.isArray(item)) {
      for (const k of Object.keys(item)) headerSet.add(k);
    }
  }
  const headers = Array.from(headerSet);
  const rows = list.map((item) => {
    const obj =
      item && typeof item === "object" && !Array.isArray(item)
        ? (item as Record<string, unknown>)
        : {};
    return headers.map((h) => {
      const v = obj[h];
      if (v === null || v === undefined) return null;
      if (typeof v === "object") return JSON.stringify(v);
      return String(v);
    });
  });
  return { headers, rows };
}

function parseXmlContent(
  content: string
): { headers: string[]; rows: Array<Array<string | null>> } {
  const parser = new DOMParser();
  const doc = parser.parseFromString(content.replace(/^\uFEFF/, ""), "application/xml");
  const parseError = doc.querySelector("parsererror");
  if (parseError) {
    throw new Error("Invalid XML file");
  }
  const recordEls = Array.from(doc.querySelectorAll("RECORD"));
  if (recordEls.length === 0) return { headers: [], rows: [] };

  const headerSet = new Set<string>();
  const records: Array<Record<string, string | null>> = [];

  for (const el of recordEls) {
    const rec: Record<string, string | null> = {};
    // Attributes format
    for (const attr of Array.from(el.attributes)) {
      headerSet.add(attr.name);
      rec[attr.name] = attr.value;
    }
    // Element format
    for (const child of Array.from(el.children)) {
      headerSet.add(child.tagName);
      rec[child.tagName] = child.textContent;
    }
    records.push(rec);
  }

  const headers = Array.from(headerSet);
  const rows = records.map((rec) => headers.map((h) => (h in rec ? rec[h] : null)));
  return { headers, rows };
}

function parseSourceContent(
  format: ImportFormat,
  content: string,
  delimiter: "TAB" | "," | ";" | "|" | " "
): { headers: string[]; rows: Array<Array<string | null>> } {
  if (format === "json") return parseJsonContent(content);
  if (format === "xml") return parseXmlContent(content);
  return parseDelimitedText(content, delimiter);
}

function buildAutoMappings(
  headers: string[],
  targetColumns: ColumnInfo[]
): FieldMapping[] {
  const targetByLower = new Map<string, ColumnInfo>();
  for (const c of targetColumns) targetByLower.set(c.name.toLowerCase(), c);

  return headers.map((h) => {
    const matched = targetByLower.get(h.toLowerCase());
    return {
      sourceCol: h,
      targetCol: matched ? matched.name : h,
      enabled: true,
      isPrimaryKey: Boolean(matched?.isPrimaryKey),
    };
  });
}

function formatSqlValue(
  raw: string | null | undefined,
  dbKind: ConnectionProfile["dbKind"],
  nullForEmptyString: boolean
): string {
  if (raw === null || raw === undefined) return "NULL";
  if (nullForEmptyString && raw === "") return "NULL";
  return escapeSqlLiteral(raw, dbKind);
}

export function ImportWizardModal({
  open,
  profile,
  database,
  schema,
  availableTables,
  defaultTargetTable,
  onClose,
}: ImportWizardModalProps) {
  const {
    language,
    connectionStates,
    appendLog,
    loadScopeObjects,
    refreshTableDataTabsForTable,
  } = useWorkbenchStore();
  const isEn = language === "en";
  const isDemo = connectionStates[profile.id] === "demo";

  const [step, setStep] = useState<1 | 2 | 3 | 4>(1);
  const [sources, setSources] = useState<ImportSourceItem[]>([]);
  const [activeSourceId, setActiveSourceId] = useState<string>("");
  const [selectedStep1Id, setSelectedStep1Id] = useState<string>("");
  const [parseError, setParseError] = useState<string | null>(null);

  // Step 3: import mode & advanced options
  const [importMode, setImportMode] = useState<ImportMode>("append");
  const [advancedOpen, setAdvancedOpen] = useState(false);
  const [useExtendedInsert, setUseExtendedInsert] = useState(true);
  const [limitStatementSize, setLimitStatementSize] = useState(true);
  const [maxStatementKb, setMaxStatementKb] = useState(1024);
  const [nullForEmptyString, setNullForEmptyString] = useState(false);
  const [ignoreForeignKeys, setIgnoreForeignKeys] = useState(false);
  const [continueOnError, setContinueOnError] = useState(true);

  // Step 4: execution state
  const [running, setRunning] = useState(false);
  const [finished, setFinished] = useState(false);
  const [hadErrors, setHadErrors] = useState(false);
  const [stats, setStats] = useState({
    tables: 0,
    processed: 0,
    errors: 0,
    added: 0,
    updated: 0,
    deleted: 0,
    elapsed: "00:00:00.00",
  });
  const [logs, setLogs] = useState<string[]>([]);
  const logEndRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    setStep(1);
    setSources([]);
    setActiveSourceId("");
    setSelectedStep1Id("");
    setParseError(null);
    setImportMode("append");
    setAdvancedOpen(false);
    setRunning(false);
    setFinished(false);
    setHadErrors(false);
    setLogs([]);
    setStats({
      tables: 0,
      processed: 0,
      errors: 0,
      added: 0,
      updated: 0,
      deleted: 0,
      elapsed: "00:00:00.00",
    });
  }, [open]);

  useEffect(() => {
    logEndRef.current?.scrollIntoView({ block: "end" });
  }, [logs]);

  const activeSource = useMemo(
    () => sources.find((s) => s.id === activeSourceId) ?? sources[0] ?? null,
    [sources, activeSourceId]
  );

  if (!open) return null;

  const fetchColumnsForTable = async (tableName: string): Promise<ColumnInfo[]> => {
    if (isDemo || !tableName) return [];
    try {
      return await tauriApi.listColumns(profile.id, database, schema, tableName);
    } catch {
      return [];
    }
  };

  const handleAddSources = async () => {
    setParseError(null);
    const paths = await tauriApi.pickImportFiles();
    if (paths.length === 0) return;

    const added: ImportSourceItem[] = [];
    for (const p of paths) {
      try {
        const res = await tauriApi.readImportFile(p, "auto");
        const format = detectFormatFromPath(res.path);
        const delimiter: ImportSourceItem["delimiter"] =
          format === "csv" ? "," : "TAB";
        const { headers, rows } = parseSourceContent(
          format,
          res.content,
          delimiter
        );

        const stem = getFileStem(res.fileName);
        const matchedTable =
          availableTables.find((t) => t.toLowerCase() === stem.toLowerCase()) ||
          defaultTargetTable ||
          availableTables[0] ||
          stem;
        const targetColumns = await fetchColumnsForTable(matchedTable);
        const mappings = buildAutoMappings(headers, targetColumns);

        added.push({
          id: `imp-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
          path: res.path,
          fileName: res.fileName,
          format,
          encoding: res.detectedEncoding || "utf-8",
          delimiter,
          rawContent: res.content,
          headers,
          rows,
          targetTable: matchedTable,
          mappings,
          targetColumns,
        });
      } catch (err) {
        setParseError(String(err));
      }
    }

    if (added.length > 0) {
      setSources((prev) => [...prev, ...added]);
      if (!activeSourceId) setActiveSourceId(added[0].id);
      if (!selectedStep1Id) setSelectedStep1Id(added[0].id);
    }
  };

  const handleSourceEncodingChange = async (id: string, encoding: string) => {
    const src = sources.find((s) => s.id === id);
    if (!src) return;
    try {
      const res = await tauriApi.readImportFile(src.path, encoding);
      const { headers, rows } = parseSourceContent(
        src.format,
        res.content,
        src.delimiter
      );
      setSources((prev) =>
        prev.map((item) =>
          item.id === id
            ? {
                ...item,
                encoding,
                rawContent: res.content,
                headers,
                rows,
                mappings: buildAutoMappings(headers, item.targetColumns),
              }
            : item
        )
      );
    } catch (err) {
      setParseError(String(err));
    }
  };

  const handleSourceDelimiterChange = (
    id: string,
    delimiter: ImportSourceItem["delimiter"]
  ) => {
    setSources((prev) =>
      prev.map((item) => {
        if (item.id !== id) return item;
        try {
          const { headers, rows } = parseSourceContent(
            item.format,
            item.rawContent,
            delimiter
          );
          return {
            ...item,
            delimiter,
            headers,
            rows,
            mappings: buildAutoMappings(headers, item.targetColumns),
          };
        } catch {
          return { ...item, delimiter };
        }
      })
    );
  };

  const handleTargetTableChange = async (id: string, targetTable: string) => {
    const targetColumns = await fetchColumnsForTable(targetTable);
    setSources((prev) =>
      prev.map((item) =>
        item.id === id
          ? {
              ...item,
              targetTable,
              targetColumns,
              mappings: buildAutoMappings(item.headers, targetColumns),
            }
          : item
      )
    );
  };

  const handleMoveSource = (direction: -1 | 1) => {
    const idx = sources.findIndex((s) => s.id === selectedStep1Id);
    if (idx === -1) return;
    const nextIdx = idx + direction;
    if (nextIdx < 0 || nextIdx >= sources.length) return;
    setSources((prev) => {
      const copy = [...prev];
      const [moved] = copy.splice(idx, 1);
      copy.splice(nextIdx, 0, moved);
      return copy;
    });
  };

  const handleRemoveSource = (id: string) => {
    setSources((prev) => prev.filter((s) => s.id !== id));
    if (selectedStep1Id === id) setSelectedStep1Id("");
    if (activeSourceId === id) setActiveSourceId("");
  };

  const updateActiveMapping = (
    idx: number,
    patch: Partial<FieldMapping>
  ) => {
    if (!activeSource) return;
    setSources((prev) =>
      prev.map((item) => {
        if (item.id !== activeSource.id) return item;
        const nextMappings = item.mappings.map((m, i) =>
          i === idx ? { ...m, ...patch } : m
        );
        return { ...item, mappings: nextMappings };
      })
    );
  };

  const pushLog = (line: string) => setLogs((prev) => [...prev, line]);

  const handleStartImport = async () => {
    if (running || sources.length === 0) return;
    setRunning(true);
    setFinished(false);
    setHadErrors(false);
    setLogs([]);

    const startedAt = Date.now();
    const timer = window.setInterval(() => {
      setStats((prev) => ({
        ...prev,
        elapsed: formatElapsedHundredths(Date.now() - startedAt),
      }));
    }, 100);

    let processed = 0;
    let errors = 0;
    let added = 0;
    let updated = 0;
    let deleted = 0;
    const touchedTables = new Set<string>();

    pushLog("[IMP] Import start");

    try {
      if (ignoreForeignKeys && !isDemo) {
        const disableSql =
          profile.dbKind === "sqlite"
            ? "PRAGMA foreign_keys = OFF"
            : profile.dbKind === "postgres"
            ? "SET session_replication_role = replica"
            : profile.dbKind === "mssql"
            ? null
            : "SET FOREIGN_KEY_CHECKS = 0";
        if (disableSql) {
          await tauriApi.executeQuery(profile.id, database, schema, disableSql);
        }
      }

      for (const src of sources) {
        const activeMaps = src.mappings.filter((m) => m.enabled && m.targetCol);
        const pkMaps = activeMaps.filter((m) => m.isPrimaryKey);
        const qualified = formatQualifiedTable(
          profile.dbKind,
          database,
          schema,
          src.targetTable
        );

        pushLog(`[IMP] Import from - ${formatFormatLabel(src.format)} ${src.path}`);
        pushLog(`[IMP] Import data [${src.targetTable}]`);
        touchedTables.add(src.targetTable);

        if (isDemo) {
          pushLog(`[IMP] Demo mode: skipped live database writes for [${src.targetTable}]`);
          continue;
        }

        if (activeMaps.length === 0) {
          pushLog(`[IMP] No columns mapped for [${src.targetTable}]`);
          continue;
        }

        const headerIndex = new Map<string, number>();
        src.headers.forEach((h, i) => headerIndex.set(h, i));

        const targetColList = activeMaps
          .map((m) => quoteIdentifier(profile.dbKind, m.targetCol))
          .join(", ");

        const buildValuesTuple = (row: Array<string | null>) => {
          const vals = activeMaps.map((m) => {
            const idx = headerIndex.get(m.sourceCol);
            const raw = idx !== undefined ? row[idx] : null;
            return formatSqlValue(raw, profile.dbKind, nullForEmptyString);
          });
          return `(${vals.join(", ")})`;
        };

        const buildWhereClause = (row: Array<string | null>) => {
          const keyMaps = pkMaps.length > 0 ? pkMaps : activeMaps;
          return keyMaps
            .map((m) => {
              const idx = headerIndex.get(m.sourceCol);
              const raw = idx !== undefined ? row[idx] : null;
              const colId = quoteIdentifier(profile.dbKind, m.targetCol);
              if (raw === null || raw === undefined || (nullForEmptyString && raw === "")) {
                return `${colId} IS NULL`;
              }
              return `${colId} = ${escapeSqlLiteral(raw, profile.dbKind)}`;
            })
            .join(" AND ");
        };

        if (importMode === "copy") {
          await tauriApi.executeQuery(profile.id, database, schema, `DELETE FROM ${qualified}`);
        }

        if (importMode === "append" || importMode === "copy") {
          if (useExtendedInsert) {
            const maxBytes = limitStatementSize ? Math.max(4, maxStatementKb) * 1024 : Infinity;
            const prefix = `INSERT INTO ${qualified} (${targetColList}) VALUES `;
            let batchTuples: string[] = [];
            let batchRowCount = 0;
            let batchSize = prefix.length;

            const flushBatch = async () => {
              if (batchTuples.length === 0) return;
              const sql = `${prefix}${batchTuples.join(", ")}`;
              try {
                await tauriApi.executeQuery(profile.id, database, schema, sql);
                added += batchRowCount;
              } catch (err) {
                errors += batchRowCount;
                pushLog(`[IMP] Error: ${String(err)}`);
                if (!continueOnError) throw err;
              } finally {
                processed += batchRowCount;
                batchTuples = [];
                batchRowCount = 0;
                batchSize = prefix.length;
              }
            };

            for (const row of src.rows) {
              const tuple = buildValuesTuple(row);
              if (batchTuples.length > 0 && batchSize + tuple.length + 2 > maxBytes) {
                await flushBatch();
              }
              batchTuples.push(tuple);
              batchRowCount += 1;
              batchSize += tuple.length + 2;
            }
            await flushBatch();
          } else {
            for (const row of src.rows) {
              const sql = `INSERT INTO ${qualified} (${targetColList}) VALUES ${buildValuesTuple(row)}`;
              try {
                await tauriApi.executeQuery(profile.id, database, schema, sql);
                added += 1;
              } catch (err) {
                errors += 1;
                pushLog(`[IMP] Error: ${String(err)}`);
                if (!continueOnError) throw err;
              } finally {
                processed += 1;
              }
            }
          }
        } else {
          for (const row of src.rows) {
            const whereSql = buildWhereClause(row);
            try {
              if (importMode === "delete") {
                const res = await tauriApi.executeQuery(
                  profile.id,
                  database,
                  schema,
                  `DELETE FROM ${qualified} WHERE ${whereSql}`
                );
                deleted += res.affectedRows ?? 1;
              } else if (importMode === "update") {
                const updateMaps =
                  pkMaps.length > 0
                    ? activeMaps.filter((m) => !m.isPrimaryKey)
                    : activeMaps;
                if (updateMaps.length > 0) {
                  const setClause = updateMaps
                    .map((m) => {
                      const idx = headerIndex.get(m.sourceCol);
                      const raw = idx !== undefined ? row[idx] : null;
                      return `${quoteIdentifier(profile.dbKind, m.targetCol)} = ${formatSqlValue(
                        raw,
                        profile.dbKind,
                        nullForEmptyString
                      )}`;
                    })
                    .join(", ");
                  const res = await tauriApi.executeQuery(
                    profile.id,
                    database,
                    schema,
                    `UPDATE ${qualified} SET ${setClause} WHERE ${whereSql}`
                  );
                  if ((res.affectedRows ?? 0) > 0) updated += res.affectedRows ?? 1;
                }
              } else if (importMode === "append-or-update" || importMode === "append-no-update") {
                const checkRes = await tauriApi.executeQuery(
                  profile.id,
                  database,
                  schema,
                  `SELECT 1 FROM ${qualified} WHERE ${whereSql} ${
                    profile.dbKind === "mssql" ? "" : "LIMIT 1"
                  }`
                );
                const exists = checkRes.rows.length > 0;
                if (exists) {
                  if (importMode === "append-or-update") {
                    const updateMaps =
                      pkMaps.length > 0
                        ? activeMaps.filter((m) => !m.isPrimaryKey)
                        : activeMaps;
                    if (updateMaps.length > 0) {
                      const setClause = updateMaps
                        .map((m) => {
                          const idx = headerIndex.get(m.sourceCol);
                          const raw = idx !== undefined ? row[idx] : null;
                          return `${quoteIdentifier(profile.dbKind, m.targetCol)} = ${formatSqlValue(
                            raw,
                            profile.dbKind,
                            nullForEmptyString
                          )}`;
                        })
                        .join(", ");
                      await tauriApi.executeQuery(
                        profile.id,
                        database,
                        schema,
                        `UPDATE ${qualified} SET ${setClause} WHERE ${whereSql}`
                      );
                      updated += 1;
                    }
                  }
                } else {
                  await tauriApi.executeQuery(
                    profile.id,
                    database,
                    schema,
                    `INSERT INTO ${qualified} (${targetColList}) VALUES ${buildValuesTuple(row)}`
                  );
                  added += 1;
                }
              }
            } catch (err) {
              errors += 1;
              pushLog(`[IMP] Error: ${String(err)}`);
              if (!continueOnError) throw err;
            } finally {
              processed += 1;
            }
          }
        }
      }

      if (ignoreForeignKeys && !isDemo) {
        const enableSql =
          profile.dbKind === "sqlite"
            ? "PRAGMA foreign_keys = ON"
            : profile.dbKind === "postgres"
            ? "SET session_replication_role = origin"
            : profile.dbKind === "mssql"
            ? null
            : "SET FOREIGN_KEY_CHECKS = 1";
        if (enableSql) {
          await tauriApi.executeQuery(profile.id, database, schema, enableSql);
        }
      }

      if (!isDemo) {
        await loadScopeObjects(profile.id, database, schema);
        for (const tbl of touchedTables) {
          await refreshTableDataTabsForTable(profile.id, database, schema, tbl);
        }
      }

      const elapsed = formatElapsedHundredths(Date.now() - startedAt);
      setStats({
        tables: touchedTables.size,
        processed,
        errors,
        added,
        updated,
        deleted,
        elapsed,
      });
      pushLog(
        `[IMP] Processed: ${processed}, Added: ${added}, Updated: ${updated}, Deleted: ${deleted}, Errors: ${errors}`
      );
      pushLog(errors > 0 ? "[IMP] Finished with errors" : "[IMP] Finished successfully");
      setHadErrors(errors > 0);
      setFinished(true);
      appendLog({
        level: errors > 0 ? "warn" : "info",
        profileName: profile.name,
        message: isEn
          ? `Import wizard completed (Processed: ${processed}, Added: ${added}, Updated: ${updated}, Deleted: ${deleted}, Errors: ${errors})`
          : `匯入精靈已完成（已處理：${processed}，已加入：${added}，已更新：${updated}，已刪除：${deleted}，錯誤：${errors}）`,
      });
    } catch (err) {
      const elapsed = formatElapsedHundredths(Date.now() - startedAt);
      setStats({
        tables: touchedTables.size,
        processed,
        errors: Math.max(errors, 1),
        added,
        updated,
        deleted,
        elapsed,
      });
      setHadErrors(true);
      pushLog(`[IMP] Import aborted: ${String(err)}`);
      appendLog({
        level: "error",
        profileName: profile.name,
        message: isEn ? `Import wizard failed: ${String(err)}` : `匯入精靈失敗：${String(err)}`,
      });
    } finally {
      window.clearInterval(timer);
      setRunning(false);
    }
  };

  const canGoNext =
    step === 1
      ? sources.length > 0
      : step === 2
      ? sources.every((s) => Boolean(s.targetTable))
      : step === 3
      ? true
      : false;

  const previewRows = activeSource ? activeSource.rows.slice(0, 100) : [];
  const activeMappings = activeSource ? activeSource.mappings.filter((m) => m.enabled) : [];
  const activeHeaderIndex = new Map<string, number>();
  activeSource?.headers.forEach((h, i) => activeHeaderIndex.set(h, i));

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4">
      <div className="flex h-[min(700px,90vh)] w-full max-w-[820px] flex-col rounded-md border border-[#cbd5e1] bg-white shadow-2xl text-xs text-[#1f2329]">
        {/* Header */}
        <div className="flex items-center justify-between border-b border-[#e2e8f0] px-4 py-2.5">
          <span className="font-semibold text-[13px]">
            {isEn ? "Import Wizard" : "匯入精靈"}
          </span>
          <button
            type="button"
            disabled={running}
            onClick={onClose}
            className="rounded p-1 text-[#64748b] hover:bg-black/10 disabled:opacity-40"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </div>

        {/* Body */}
        <div className="flex min-h-0 flex-1 flex-col px-5 py-4">
          {step === 1 && (
            <>
              <p className="mb-3 text-[13px] text-[#2563eb]">
                {isEn ? "Source Files and Target Tables" : "來源檔案和目標資料表"}
              </p>

              <div className="mb-2 flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => void handleAddSources()}
                  className="flex h-7 items-center gap-1.5 rounded border border-[#2563eb] bg-[#eff6ff] px-3.5 font-medium text-[#1d4ed8] hover:bg-[#dbeafe]"
                >
                  <Plus className="h-3.5 w-3.5" />
                  <span>{isEn ? "Add Source" : "加入來源"}</span>
                </button>
                {parseError && (
                  <span className="truncate text-[11px] text-[#dc2626]" title={parseError}>
                    {parseError}
                  </span>
                )}
              </div>

              <div className="flex min-h-0 flex-1 flex-col overflow-hidden rounded border border-[#cbd5e1]">
                {sources.length === 0 ? (
                  <div className="flex flex-1 items-center justify-center px-6 text-center text-[#64748b]">
                    {isEn
                      ? 'Click "Add Source" to add Text, CSV, JSON, or XML files.'
                      : "按一下「加入來源」以新增文字、CSV、JSON、XML 檔案。"}
                  </div>
                ) : (
                  <div className="min-h-0 flex-1 overflow-y-auto">
                    <div className="grid grid-cols-[1fr_130px_90px_160px_32px] border-b border-[#cbd5e1] bg-[#f4f6f9] text-[11px] font-medium text-[#334155]">
                      <div className="border-r border-[#e2e8f0] px-2 py-1">
                        {isEn ? "Source File" : "來源檔案"}
                      </div>
                      <div className="border-r border-[#e2e8f0] px-2 py-1">
                        {isEn ? "Encoding" : "編碼"}
                      </div>
                      <div className="border-r border-[#e2e8f0] px-2 py-1">
                        {isEn ? "Delimiter" : "分隔符號"}
                      </div>
                      <div className="border-r border-[#e2e8f0] px-2 py-1">
                        {isEn ? "Target Table" : "目標資料表"}
                      </div>
                      <div />
                    </div>
                    {sources.map((src) => {
                      const selected = selectedStep1Id === src.id;
                      return (
                        <div
                          key={src.id}
                          onClick={() => setSelectedStep1Id(src.id)}
                          className={`grid grid-cols-[1fr_130px_90px_160px_32px] items-center border-b border-[#e2e8f0] text-[11px] ${
                            selected ? "bg-[#dbeafe]" : "hover:bg-[#f8fafc]"
                          }`}
                        >
                          <div className="flex min-w-0 items-center gap-1.5 border-r border-[#e2e8f0] px-2 py-1.5">
                            <FileText className="h-3.5 w-3.5 flex-shrink-0 text-[#64748b]" />
                            <div className="min-w-0">
                              <div className="truncate font-medium" title={src.path}>
                                {src.fileName}
                              </div>
                              <div className="truncate font-mono text-[10px] text-[#64748b]">
                                {src.rows.length} {isEn ? "rows" : "列"} · {src.headers.length}{" "}
                                {isEn ? "cols" : "欄"}
                              </div>
                            </div>
                          </div>
                          <div className="border-r border-[#e2e8f0] px-1 py-1">
                            <select
                              value={src.encoding}
                              onChange={(e) =>
                                void handleSourceEncodingChange(src.id, e.target.value)
                              }
                              className="h-6 w-full rounded border border-[#cbd5e1] bg-white px-1 text-[10px]"
                            >
                              {IMPORT_ENCODINGS.map((opt) => (
                                <option key={opt.value} value={opt.value}>
                                  {opt.label}
                                </option>
                              ))}
                            </select>
                          </div>
                          <div className="border-r border-[#e2e8f0] px-1 py-1">
                            {src.format === "txt" || src.format === "csv" ? (
                              <select
                                value={src.delimiter}
                                onChange={(e) =>
                                  handleSourceDelimiterChange(
                                    src.id,
                                    e.target.value as ImportSourceItem["delimiter"]
                                  )
                                }
                                className="h-6 w-full rounded border border-[#cbd5e1] bg-white px-1 text-[10px]"
                              >
                                <option value="TAB">{isEn ? "Tab" : "定位點"}</option>
                                <option value=",">,</option>
                                <option value=";">;</option>
                                <option value="|">|</option>
                                <option value=" ">{isEn ? "Space" : "空白"}</option>
                              </select>
                            ) : (
                              <span className="block px-1 text-[10px] text-[#94a3b8]">
                                {src.format.toUpperCase()}
                              </span>
                            )}
                          </div>
                          <div className="border-r border-[#e2e8f0] px-1 py-1">
                            <select
                              value={src.targetTable}
                              onChange={(e) =>
                                void handleTargetTableChange(src.id, e.target.value)
                              }
                              className="h-6 w-full rounded border border-[#cbd5e1] bg-white px-1 font-mono text-[10px]"
                            >
                              {availableTables.map((t) => (
                                <option key={t} value={t}>
                                  {t}
                                </option>
                              ))}
                            </select>
                          </div>
                          <div className="flex items-center justify-center">
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                handleRemoveSource(src.id);
                              }}
                              title={isEn ? "Remove" : "移除"}
                              className="rounded p-1 text-[#dc2626] hover:bg-[#fee2e2]"
                            >
                              <Trash2 className="h-3.5 w-3.5" />
                            </button>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>

              <div className="mt-2 flex items-center gap-1">
                <button
                  type="button"
                  disabled={!selectedStep1Id}
                  onClick={() => handleMoveSource(-1)}
                  className="rounded p-1 hover:bg-black/10 disabled:opacity-35"
                >
                  <ArrowUp className="h-3.5 w-3.5" />
                </button>
                <button
                  type="button"
                  disabled={!selectedStep1Id}
                  onClick={() => handleMoveSource(1)}
                  className="rounded p-1 hover:bg-black/10 disabled:opacity-35"
                >
                  <ArrowDown className="h-3.5 w-3.5" />
                </button>
              </div>
            </>
          )}

          {step === 2 && (
            <>
              <p className="mb-3 text-[13px] text-[#2563eb]">
                {isEn ? "Settings" : "設定"}
              </p>

              <div className="flex min-h-0 flex-1 gap-3">
                {/* Left: source file tree */}
                <div className="flex w-48 flex-shrink-0 flex-col">
                  <div className="mb-1 text-[11px] font-medium">
                    {isEn ? "Import Files" : "匯入檔案"}
                  </div>
                  <div className="min-h-0 flex-1 overflow-y-auto rounded border border-[#cbd5e1] p-1">
                    {sources.map((src) => {
                      const isActive = activeSource?.id === src.id;
                      return (
                        <button
                          key={src.id}
                          type="button"
                          onClick={() => setActiveSourceId(src.id)}
                          className={`mb-1 flex w-full flex-col rounded px-2 py-1 text-left ${
                            isActive ? "bg-[#2563eb] text-white" : "hover:bg-[#f1f5f9]"
                          }`}
                        >
                          <span className="flex items-center gap-1.5 truncate font-medium">
                            <FileText className="h-3.5 w-3.5 flex-shrink-0" />
                            <span className="truncate">{src.fileName}</span>
                          </span>
                          <span
                            className={`mt-0.5 flex items-center gap-1.5 pl-4 text-[10px] ${
                              isActive ? "text-white/90" : "text-[#64748b]"
                            }`}
                          >
                            <Table2 className="h-3 w-3 flex-shrink-0" />
                            <span className="truncate font-mono">{src.targetTable}</span>
                          </span>
                        </button>
                      );
                    })}
                  </div>
                </div>

                {/* Right: field mapping */}
                {activeSource && (
                  <div className="flex min-w-0 flex-1 flex-col">
                    <div className="mb-2 grid grid-cols-[88px_1fr] gap-y-1 text-[11px]">
                      <span className="text-[#64748b]">{isEn ? "Source:" : "來源:"}</span>
                      <span className="truncate font-mono" title={activeSource.path}>
                        {activeSource.path}
                      </span>
                      <span className="text-[#64748b]">
                        {isEn ? "Target Table:" : "目標資料表:"}
                      </span>
                      <span className="font-mono">{activeSource.targetTable}</span>
                    </div>

                    <div className="mb-1 text-[11px] font-medium">
                      {isEn ? "Field Mapping:" : "欄位對應:"}
                    </div>
                    <div className="min-h-0 flex-1 overflow-y-auto rounded border border-[#cbd5e1]">
                      <div className="grid grid-cols-[32px_1fr_1fr_76px] border-b border-[#cbd5e1] bg-[#f4f6f9] text-[11px] font-medium text-[#334155]">
                        <div className="border-r border-[#e2e8f0] px-2 py-1" />
                        <div className="border-r border-[#e2e8f0] px-2 py-1">
                          {isEn ? "Source Field" : "來源欄位"}
                        </div>
                        <div className="border-r border-[#e2e8f0] px-2 py-1">
                          {isEn ? "Target Field" : "目標欄位"}
                        </div>
                        <div className="px-2 py-1 text-center">
                          {isEn ? "Primary Key" : "主索引鍵"}
                        </div>
                      </div>
                      {activeSource.mappings.map((m, idx) => (
                        <div
                          key={`${m.sourceCol}-${idx}`}
                          className="grid grid-cols-[32px_1fr_1fr_76px] items-center border-b border-[#e2e8f0] text-[11px]"
                        >
                          <div className="flex items-center justify-center border-r border-[#e2e8f0] py-1">
                            <input
                              type="checkbox"
                              checked={m.enabled}
                              onChange={(e) =>
                                updateActiveMapping(idx, { enabled: e.target.checked })
                              }
                            />
                          </div>
                          <div className="truncate border-r border-[#e2e8f0] px-2 py-1 font-mono">
                            {m.sourceCol}
                          </div>
                          <div className="border-r border-[#e2e8f0] px-1 py-0.5">
                            {activeSource.targetColumns.length > 0 ? (
                              <select
                                value={m.targetCol}
                                onChange={(e) =>
                                  updateActiveMapping(idx, { targetCol: e.target.value })
                                }
                                className="h-6 w-full rounded border border-transparent bg-transparent px-1 font-mono text-[11px] focus:border-[#2563eb] focus:bg-white"
                              >
                                <option value="">{isEn ? "(skip)" : "(略過)"}</option>
                                {activeSource.targetColumns.map((col) => (
                                  <option key={col.name} value={col.name}>
                                    {col.name}
                                  </option>
                                ))}
                              </select>
                            ) : (
                              <input
                                type="text"
                                value={m.targetCol}
                                onChange={(e) =>
                                  updateActiveMapping(idx, { targetCol: e.target.value })
                                }
                                className="h-6 w-full rounded border border-transparent bg-transparent px-1 font-mono text-[11px] focus:border-[#2563eb] focus:bg-white"
                              />
                            )}
                          </div>
                          <div className="flex items-center justify-center py-1">
                            <button
                              type="button"
                              onClick={() =>
                                updateActiveMapping(idx, { isPrimaryKey: !m.isPrimaryKey })
                              }
                              title={isEn ? "Toggle Primary Key" : "切換主索引鍵"}
                              className={`rounded p-0.5 ${
                                m.isPrimaryKey
                                  ? "text-[#d97706]"
                                  : "text-[#cbd5e1] hover:text-[#94a3b8]"
                              }`}
                            >
                              <KeyRound className="h-3.5 w-3.5" />
                            </button>
                          </div>
                        </div>
                      ))}
                    </div>
                  </div>
                )}
              </div>

              {/* Bottom: preview */}
              <div className="mt-3 flex h-44 flex-shrink-0 flex-col">
                <div className="mb-1 flex items-center justify-between text-[11px]">
                  <span className="font-medium">{isEn ? "Result Preview:" : "結果預覽:"}</span>
                  <span className="text-[#64748b]">
                    {isEn ? "*Showing first 100 rows" : "*顯示前 100 列"}
                  </span>
                </div>
                <div className="min-h-0 flex-1 overflow-auto rounded border border-[#cbd5e1]">
                  {activeMappings.length > 0 ? (
                    <table className="w-full border-collapse text-left font-mono text-[11px]">
                      <thead className="sticky top-0 bg-[#f4f6f9] text-[#334155]">
                        <tr>
                          {activeMappings.map((m, i) => (
                            <th
                              key={`${m.sourceCol}-${i}`}
                              className="border-b border-r border-[#e2e8f0] px-2 py-1 font-semibold whitespace-nowrap"
                            >
                              {m.targetCol || m.sourceCol}
                            </th>
                          ))}
                        </tr>
                      </thead>
                      <tbody>
                        {previewRows.map((row, rIdx) => (
                          <tr key={rIdx} className="border-b border-[#e2e8f0]">
                            {activeMappings.map((m, cIdx) => {
                              const idx = activeHeaderIndex.get(m.sourceCol);
                              const val = idx !== undefined ? row[idx] : null;
                              return (
                                <td
                                  key={cIdx}
                                  className="max-w-[200px] truncate border-r border-[#e2e8f0] px-2 py-1 whitespace-nowrap"
                                >
                                  {val === null || val === undefined ? (
                                    <span className="italic text-[#94a3b8]">NULL</span>
                                  ) : (
                                    val
                                  )}
                                </td>
                              );
                            })}
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  ) : (
                    <div className="flex h-full items-center justify-center text-[#64748b]">
                      {isEn ? "No preview data" : "無預覽資料"}
                    </div>
                  )}
                </div>
              </div>
            </>
          )}

          {step === 3 && (
            <>
              <p className="mb-4 text-[13px] text-[#2563eb]">
                {isEn
                  ? "Please select an import mode."
                  : "請選取一個所需的匯入模式。"}
              </p>

              <div className="mb-2 text-[11px] font-medium">
                {isEn ? "Import mode:" : "匯入模式:"}
              </div>
              <div className="space-y-2.5 pl-1">
                {[
                  {
                    id: "append" as const,
                    zh: "附加：加入記錄到目標資料表",
                    en: "Append: add records to the destination table",
                  },
                  {
                    id: "update" as const,
                    zh: "更新：更新目標和來源記錄相符的記錄",
                    en: "Update: update records in the destination with matching records from source",
                  },
                  {
                    id: "append-or-update" as const,
                    zh: "附加或更新：如果目標存在相同記錄，更新它。否則，加入它",
                    en: "Append or Update: if a record exists in destination, update it; otherwise add it",
                  },
                  {
                    id: "append-no-update" as const,
                    zh: "附加而不更新：如果目標存在相同記錄，跳過它。否則，加入它",
                    en: "Append/No Update: if a record exists in destination, skip it; otherwise add it",
                  },
                  {
                    id: "delete" as const,
                    zh: "刪除：刪除目標中和來源記錄相符的記錄",
                    en: "Delete: delete records in destination that match records from source",
                  },
                  {
                    id: "copy" as const,
                    zh: "複製：刪除目標全部記錄，並從來源重新匯入",
                    en: "Copy: delete all records in destination, and repopulate from the source",
                  },
                ].map((opt) => (
                  <label key={opt.id} className="flex cursor-pointer items-center gap-2">
                    <input
                      type="radio"
                      name="import-mode"
                      checked={importMode === opt.id}
                      onChange={() => setImportMode(opt.id)}
                    />
                    <span>{isEn ? opt.en : opt.zh}</span>
                  </label>
                ))}
              </div>

              <div className="mt-auto flex justify-end pt-4">
                <button
                  type="button"
                  onClick={() => setAdvancedOpen(true)}
                  className="h-7 rounded border border-[#cbd5e1] bg-[#f8f9fb] px-5 hover:bg-[#eff6ff]"
                >
                  {isEn ? "Advanced" : "進階"}
                </button>
              </div>
            </>
          )}

          {step === 4 && (
            <>
              <p className="mb-3 text-[13px] text-[#2563eb]">
                {isEn
                  ? "We have collected all the information needed to import your data. Click [Start] to begin importing."
                  : "我們已收集精靈匯入資料時所需的全部資訊。點選 [開始] 按鈕進行匯入。"}
              </p>

              <div className="mb-3 grid grid-cols-[100px_1fr] gap-y-1 text-[11px]">
                <span className="text-[#64748b]">{isEn ? "Tables:" : "資料表:"}</span>
                <span className="font-mono">{logs.length > 0 ? stats.tables : ""}</span>
                <span className="text-[#64748b]">{isEn ? "Processed:" : "已處理:"}</span>
                <span className="font-mono">{logs.length > 0 ? stats.processed : ""}</span>
                <span className="text-[#64748b]">{isEn ? "Errors:" : "錯誤:"}</span>
                <span className="font-mono">{logs.length > 0 ? stats.errors : ""}</span>
                <span className="text-[#64748b]">{isEn ? "Added:" : "已加入:"}</span>
                <span className="font-mono">{logs.length > 0 ? stats.added : ""}</span>
                <span className="text-[#64748b]">{isEn ? "Updated:" : "已更新:"}</span>
                <span className="font-mono">{logs.length > 0 ? stats.updated : ""}</span>
                <span className="text-[#64748b]">{isEn ? "Deleted:" : "已刪除:"}</span>
                <span className="font-mono">{logs.length > 0 ? stats.deleted : ""}</span>
                <span className="text-[#64748b]">{isEn ? "Time:" : "時間:"}</span>
                <span className="font-mono">{logs.length > 0 ? stats.elapsed : ""}</span>
              </div>

              <div className="min-h-0 flex-1 overflow-y-auto rounded border border-[#cbd5e1] bg-[#f8f9fb] p-2.5 font-mono text-[11px] leading-relaxed">
                {logs.map((line, i) => (
                  <div key={i}>{line}</div>
                ))}
                <div ref={logEndRef} />
              </div>

              {(running || finished || hadErrors) && (
                <div className="mt-2.5 h-3 w-full overflow-hidden rounded-sm bg-[#e2e8f0]">
                  <div
                    className={`h-full w-full transition-colors ${
                      hadErrors
                        ? "bg-[#d97706]"
                        : running
                        ? "animate-pulse bg-[#2563eb]"
                        : "bg-[#16a34a]"
                    }`}
                  />
                </div>
              )}
            </>
          )}
        </div>

        {/* Footer */}
        <div className="flex items-center justify-end gap-1.5 border-t border-[#e2e8f0] bg-[#f8f9fb] px-4 py-2.5">
          {step > 1 && (
            <>
              <button
                type="button"
                disabled={running}
                onClick={() => setStep(1)}
                className="h-7 rounded border border-[#cbd5e1] bg-white px-2.5 hover:bg-[#eff6ff] disabled:opacity-40"
              >
                {"<<"}
              </button>
              <button
                type="button"
                disabled={running}
                onClick={() => setStep((s) => Math.max(1, s - 1) as 1 | 2 | 3 | 4)}
                className="h-7 rounded border border-[#cbd5e1] bg-white px-3 hover:bg-[#eff6ff] disabled:opacity-40"
              >
                {isEn ? "< Back" : "< 上一步"}
              </button>
            </>
          )}

          {step < 4 ? (
            <>
              <button
                type="button"
                disabled={!canGoNext}
                onClick={() => setStep((s) => Math.min(4, s + 1) as 1 | 2 | 3 | 4)}
                className="h-7 rounded border border-[#2563eb] bg-[#eff6ff] px-4 font-medium text-[#1d4ed8] hover:bg-[#dbeafe] disabled:border-[#cbd5e1] disabled:bg-white disabled:text-[#94a3b8]"
              >
                {isEn ? "Next >" : "下一步 >"}
              </button>
              <button
                type="button"
                disabled={sources.length === 0}
                onClick={() => setStep(4)}
                className="h-7 rounded border border-[#cbd5e1] bg-white px-2.5 hover:bg-[#eff6ff] disabled:opacity-40"
              >
                {">>"}
              </button>
            </>
          ) : (
            <button
              type="button"
              disabled={running || sources.length === 0}
              onClick={() => void handleStartImport()}
              className="flex h-7 items-center gap-1.5 rounded border border-[#2563eb] bg-[#2563eb] px-5 font-medium text-white hover:bg-[#1d4ed8] disabled:opacity-50"
            >
              {running && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
              <span>{isEn ? "Start" : "開始"}</span>
            </button>
          )}

          <button
            type="button"
            disabled={running}
            onClick={onClose}
            className="h-7 rounded border border-[#cbd5e1] bg-white px-4 hover:bg-[#f1f5f9] disabled:opacity-40"
          >
            {finished ? (isEn ? "Close" : "關閉") : isEn ? "Cancel" : "取消"}
          </button>
        </div>
      </div>

      {/* Advanced Options Sub-Dialog */}
      {advancedOpen && (
        <div className="fixed inset-0 z-[60] flex items-center justify-center bg-black/40 p-4">
          <div className="w-full max-w-[380px] rounded-md border border-[#cbd5e1] bg-white shadow-2xl text-xs">
            <div className="flex items-center justify-between border-b border-[#e2e8f0] px-4 py-2">
              <span className="font-semibold">{isEn ? "Advanced" : "進階"}</span>
              <button
                type="button"
                onClick={() => setAdvancedOpen(false)}
                className="rounded p-1 text-[#64748b] hover:bg-black/10"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            </div>
            <div className="space-y-3 p-4">
              <div className="space-y-2">
                <label className="flex cursor-pointer items-center gap-2">
                  <input
                    type="checkbox"
                    checked={useExtendedInsert}
                    onChange={(e) => setUseExtendedInsert(e.target.checked)}
                  />
                  <span>
                    {isEn ? "Use extended insert statements" : "使用延伸插入陳述式"}
                  </span>
                </label>
                <div className="flex items-center gap-2 pl-5">
                  <label className="flex cursor-pointer items-center gap-2">
                    <input
                      type="checkbox"
                      disabled={!useExtendedInsert}
                      checked={limitStatementSize}
                      onChange={(e) => setLimitStatementSize(e.target.checked)}
                    />
                    <span className={!useExtendedInsert ? "opacity-50" : ""}>
                      {isEn ? "Max statement size:" : "最大陳述式大小:"}
                    </span>
                  </label>
                  <input
                    type="number"
                    min={4}
                    disabled={!useExtendedInsert || !limitStatementSize}
                    value={maxStatementKb}
                    onChange={(e) => setMaxStatementKb(Math.max(4, Number(e.target.value) || 4))}
                    className="h-6 w-20 rounded border border-[#cbd5e1] bg-white px-1.5 font-mono text-[11px] disabled:opacity-45"
                  />
                  <span className="text-[#64748b]">KB</span>
                </div>
              </div>

              <label className="flex cursor-pointer items-center gap-2">
                <input
                  type="checkbox"
                  checked={nullForEmptyString}
                  onChange={(e) => setNullForEmptyString(e.target.checked)}
                />
                <span>
                  {isEn ? "Use NULL for empty string" : "使用 NULL 代替空白字串"}
                </span>
              </label>

              <label className="flex cursor-pointer items-center gap-2">
                <input
                  type="checkbox"
                  checked={ignoreForeignKeys}
                  onChange={(e) => setIgnoreForeignKeys(e.target.checked)}
                />
                <span>
                  {isEn
                    ? "Ignore foreign key constraints"
                    : "忽略外部索引鍵條件約束"}
                </span>
              </label>

              <label className="flex cursor-pointer items-center gap-2">
                <input
                  type="checkbox"
                  checked={continueOnError}
                  onChange={(e) => setContinueOnError(e.target.checked)}
                />
                <span>{isEn ? "Continue on error" : "遇到錯誤時繼續"}</span>
              </label>
            </div>
            <div className="flex justify-end gap-2 border-t border-[#e2e8f0] px-4 py-2">
              <button
                type="button"
                onClick={() => setAdvancedOpen(false)}
                className="h-7 rounded border border-[#2563eb] bg-[#eff6ff] px-4 font-medium text-[#1d4ed8] hover:bg-[#dbeafe]"
              >
                {isEn ? "OK" : "確定"}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

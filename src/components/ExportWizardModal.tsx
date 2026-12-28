import { useEffect, useMemo, useRef, useState } from "react";
import { ChevronDown, Eye, Loader2, MoreHorizontal, Table2, X } from "lucide-react";
import { escapeSqlLiteral, formatQualifiedTable, quoteIdentifier } from "../lib/sql-builder";
import { tauriApi } from "../lib/tauri-api";
import { useWorkbenchStore } from "../store/workbenchStore";
import type { CellValue, ColumnInfo, ConnectionProfile } from "../types/database";

export interface ExportWizardTarget {
  kind: "table" | "view";
  name: string;
}

interface ExportWizardModalProps {
  open: boolean;
  profile: ConnectionProfile;
  database: string;
  schema?: string | null;
  availableObjects: ExportWizardTarget[];
  initialSelectedNames: string[];
  onClose: () => void;
}

type ExportFormat = "txt" | "csv" | "json" | "xml" | "html" | "sql";
type RecordSeparator = "CRLF" | "LF" | "CR";
type FieldDelimiter = "TAB" | "," | ";" | " " | "|";
type TextQualifier = '"' | "'" | "";
type DateOrder = "DMY" | "YMD" | "MDY";
type BinaryEncoding = "Base64" | "Hex";
type TimestampPattern = "YYYYMMDD" | "YYYY-MM-DD" | "YYYYMMDD_HHMMSS" | "YYYYMMDDHHmmss";

const ENCODING_OPTIONS = [
  { value: "ibm866", label: "866 (Cyrillic DOS / IBM866)" },
  { value: "windows-874", label: "874 (Thai)" },
  { value: "shift_jis", label: "932 (Japanese Shift-JIS)" },
  { value: "gbk", label: "936 (Chinese Simplified GBK)" },
  { value: "euc-kr", label: "949 (Korean / EUC-KR)" },
  { value: "big5", label: "950 (Chinese Traditional Big5)" },
  { value: "utf-16le", label: "1200 (UTF-16 LE)" },
  { value: "utf-16be", label: "1201 (UTF-16 BE)" },
  { value: "windows-1250", label: "1250 (Central European)" },
  { value: "windows-1251", label: "1251 (Cyrillic Windows)" },
  { value: "windows-1252", label: "1252 (Western European)" },
  { value: "windows-1253", label: "1253 (Greek)" },
  { value: "windows-1254", label: "1254 (Turkish)" },
  { value: "windows-1255", label: "1255 (Hebrew)" },
  { value: "windows-1256", label: "1256 (Arabic)" },
  { value: "windows-1257", label: "1257 (Baltic)" },
  { value: "windows-1258", label: "1258 (Vietnamese)" },
  { value: "macintosh", label: "10000 (Western European Mac)" },
  { value: "x-mac-cyrillic", label: "10007 (Cyrillic Mac)" },
  { value: "koi8-r", label: "20866 (Cyrillic KOI8-R)" },
  { value: "koi8-u", label: "21866 (Ukrainian KOI8-U)" },
  { value: "iso-8859-2", label: "28592 (Central European ISO)" },
  { value: "iso-8859-3", label: "28593 (Latin 3 ISO)" },
  { value: "iso-8859-4", label: "28594 (Baltic ISO)" },
  { value: "iso-8859-5", label: "28595 (Cyrillic ISO)" },
  { value: "iso-8859-6", label: "28596 (Arabic ISO)" },
  { value: "iso-8859-7", label: "28597 (Greek ISO)" },
  { value: "iso-8859-8", label: "28598 (Hebrew ISO Visual)" },
  { value: "iso-8859-10", label: "28600 (Nordic ISO)" },
  { value: "iso-8859-13", label: "28603 (Estonian ISO)" },
  { value: "iso-8859-14", label: "28604 (Celtic ISO)" },
  { value: "iso-8859-15", label: "28605 (Latin 9 ISO)" },
  { value: "iso-8859-16", label: "28606 (South-Eastern European ISO)" },
  { value: "iso-8859-8-i", label: "38598 (Hebrew ISO Logical)" },
  { value: "iso-2022-jp", label: "50220 (Japanese JIS)" },
  { value: "euc-jp", label: "51932 (Japanese EUC-JP)" },
  { value: "gb18030", label: "54936 (Chinese Simplified GB18030)" },
  { value: "utf-8", label: "65001 (UTF-8)" },
  { value: "utf-8-bom", label: "65001 (UTF-8 with BOM)" },
] as const;

const FORMAT_OPTIONS: Array<{
  id: ExportFormat;
  labelZh: string;
  labelEn: string;
  supported: boolean;
}> = [
  { id: "txt", labelZh: "文字檔案 (*.txt)", labelEn: "Text file (*.txt)", supported: true },
  { id: "csv", labelZh: "CSV 檔案 (*.csv)", labelEn: "CSV file (*.csv)", supported: true },
  { id: "json", labelZh: "JSON 檔案 (*.json)", labelEn: "JSON file (*.json)", supported: true },
  { id: "xml", labelZh: "XML 檔案 (*.xml)", labelEn: "XML file (*.xml)", supported: true },
  { id: "html", labelZh: "HTML 檔案 (*.htm;*.html)", labelEn: "HTML file (*.htm;*.html)", supported: true },
  { id: "sql", labelZh: "SQL 指令碼檔案 (*.sql)", labelEn: "SQL script file (*.sql)", supported: true },
];

function joinDirAndFile(dir: string, fileName: string): string {
  if (!dir) return fileName;
  const sep = dir.includes("\\") ? "\\" : "/";
  const trimmed = dir.replace(/[\\/]+$/, "");
  return `${trimmed}${sep}${fileName}`;
}

function formatTimestamp(pattern: TimestampPattern, d = new Date()): string {
  const pad = (n: number) => String(n).padStart(2, "0");
  const YYYY = String(d.getFullYear());
  const MM = pad(d.getMonth() + 1);
  const DD = pad(d.getDate());
  const HH = pad(d.getHours());
  const mm = pad(d.getMinutes());
  const ss = pad(d.getSeconds());
  switch (pattern) {
    case "YYYY-MM-DD":
      return `${YYYY}-${MM}-${DD}`;
    case "YYYYMMDD_HHMMSS":
      return `${YYYY}${MM}${DD}_${HH}${mm}${ss}`;
    case "YYYYMMDDHHmmss":
      return `${YYYY}${MM}${DD}${HH}${mm}${ss}`;
    case "YYYYMMDD":
    default:
      return `${YYYY}${MM}${DD}`;
  }
}

function applyTimestampToPath(filePath: string, pattern: TimestampPattern): string {
  const ts = formatTimestamp(pattern);
  const dotIdx = filePath.lastIndexOf(".");
  const sepIdx = Math.max(filePath.lastIndexOf("/"), filePath.lastIndexOf("\\"));
  if (dotIdx > sepIdx) {
    return `${filePath.slice(0, dotIdx)}_${ts}${filePath.slice(dotIdx)}`;
  }
  return `${filePath}_${ts}`;
}

function formatElapsed(ms: number): string {
  const totalSeconds = Math.floor(ms / 1000);
  const hh = String(Math.floor(totalSeconds / 3600)).padStart(2, "0");
  const mm = String(Math.floor((totalSeconds % 3600) / 60)).padStart(2, "0");
  const ss = String(totalSeconds % 60).padStart(2, "0");
  return `${hh}:${mm}:${ss}`;
}

interface TxtFormatOptions {
  includeHeaders: boolean;
  recordSeparator: RecordSeparator;
  fieldDelimiter: FieldDelimiter;
  textQualifier: TextQualifier;
  blankIfZero: boolean;
  zeroPadDate: boolean;
  dateOrder: DateOrder;
  dateSeparator: string;
  timeSeparator: string;
  decimalSymbol: string;
  binaryEncoding: BinaryEncoding;
}

const ISO_DATE_RE = /^(\d{4})-(\d{2})-(\d{2})(?:[T ](\d{2}):(\d{2}):(\d{2})(?:\.\d+)?(?:Z|[+-]\d{2}:?\d{2})?)?$/;

function formatTxtCellValue(val: CellValue | undefined, opts: TxtFormatOptions): string {
  if (val === null || val === undefined) return "";

  if (typeof val === "number") {
    if (opts.blankIfZero && val === 0) return "";
    const str = String(val);
    return opts.decimalSymbol && opts.decimalSymbol !== "."
      ? str.replace(".", opts.decimalSymbol)
      : str;
  }

  if (typeof val === "boolean") {
    return val ? "true" : "false";
  }

  if (typeof val === "object") {
    return JSON.stringify(val);
  }

  // String handling: detect ISO date/datetime
  const match = ISO_DATE_RE.exec(val);
  if (match) {
    const [, yyyy, mmRaw, ddRaw, hhRaw, miRaw, ssRaw] = match;
    const mm = opts.zeroPadDate ? mmRaw : String(Number(mmRaw));
    const dd = opts.zeroPadDate ? ddRaw : String(Number(ddRaw));
    const dateParts =
      opts.dateOrder === "YMD"
        ? [yyyy, mm, dd]
        : opts.dateOrder === "MDY"
        ? [mm, dd, yyyy]
        : [dd, mm, yyyy];
    const dateStr = dateParts.join(opts.dateSeparator);
    if (hhRaw !== undefined && miRaw !== undefined && ssRaw !== undefined) {
      const timeStr = [hhRaw, miRaw, ssRaw].join(opts.timeSeparator);
      return `${dateStr} ${timeStr}`;
    }
    return dateStr;
  }

  return val;
}

function wrapWithQualifier(raw: string, qualifier: TextQualifier): string {
  if (!qualifier) return raw;
  const escaped = raw.split(qualifier).join(`${qualifier}${qualifier}`);
  return `${qualifier}${escaped}${qualifier}`;
}

function buildTxtContent(
  headers: string[],
  rows: CellValue[][],
  opts: TxtFormatOptions
): string {
  const eol =
    opts.recordSeparator === "CRLF"
      ? "\r\n"
      : opts.recordSeparator === "CR"
      ? "\r"
      : "\n";
  const sep = opts.fieldDelimiter === "TAB" ? "\t" : opts.fieldDelimiter;

  const lines: string[] = [];
  if (opts.includeHeaders) {
    lines.push(headers.map((h) => wrapWithQualifier(h, opts.textQualifier)).join(sep));
  }
  for (const row of rows) {
    lines.push(
      row
        .map((cell) => {
          const text = formatTxtCellValue(cell, opts);
          if (cell === null || cell === undefined) {
            return opts.textQualifier ? `${opts.textQualifier}${opts.textQualifier}` : "";
          }
          return wrapWithQualifier(text, opts.textQualifier);
        })
        .join(sep)
    );
  }
  return lines.join(eol) + eol;
}

function buildJsonContent(
  headers: string[],
  rows: CellValue[][],
  opts: TxtFormatOptions,
  useLegacyRecords: boolean
): string {
  const records = rows.map((row) => {
    const obj: Record<string, CellValue> = {};
    headers.forEach((h, idx) => {
      const val = row[idx];
      if (val === null || val === undefined) {
        obj[h] = null;
      } else if (typeof val === "number") {
        obj[h] =
          opts.decimalSymbol && opts.decimalSymbol !== "."
            ? String(val).replace(".", opts.decimalSymbol)
            : val;
      } else if (typeof val === "boolean" || typeof val === "object") {
        obj[h] = val;
      } else if (ISO_DATE_RE.test(val)) {
        obj[h] = formatTxtCellValue(val, opts);
      } else {
        obj[h] = val;
      }
    });
    return obj;
  });

  const payload = useLegacyRecords ? { RECORDS: records } : records;
  return JSON.stringify(payload, null, 2);
}

function escapeXml(raw: string): string {
  return raw
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
}

function sanitizeXmlTag(name: string): string {
  const cleaned = name.replace(/[^a-zA-Z0-9_.-]/g, "_");
  if (!cleaned || /^[0-9.-]/.test(cleaned)) return `_${cleaned}`;
  return cleaned;
}

function buildXmlContent(
  headers: string[],
  rows: CellValue[][],
  opts: TxtFormatOptions,
  encoding: string,
  useAttributes: boolean
): string {
  const encLabel =
    encoding === "utf-8" || encoding === "utf-8-bom"
      ? "utf-8"
      : encoding === "utf-16le" || encoding === "utf-16be"
      ? "utf-16"
      : encoding;
  const lines: string[] = [
    `<?xml version="1.0" encoding="${encLabel}"?>`,
    "<RECORDS>",
  ];

  for (const row of rows) {
    if (useAttributes) {
      const attrs = headers
        .map((h, idx) => {
          const val = row[idx];
          if (val === null || val === undefined) return "";
          const text = formatTxtCellValue(val, opts);
          return ` ${sanitizeXmlTag(h)}="${escapeXml(text)}"`;
        })
        .join("");
      lines.push(`  <RECORD${attrs}/>`);
    } else {
      lines.push("  <RECORD>");
      headers.forEach((h, idx) => {
        const tag = sanitizeXmlTag(h);
        const val = row[idx];
        if (val === null || val === undefined) {
          lines.push(`    <${tag} />`);
        } else {
          const text = formatTxtCellValue(val, opts);
          lines.push(`    <${tag}>${escapeXml(text)}</${tag}>`);
        }
      });
      lines.push("  </RECORD>");
    }
  }

  lines.push("</RECORDS>");
  return lines.join("\r\n") + "\r\n";
}

function escapeHtml(raw: string): string {
  return raw
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function buildHtmlContent(
  headers: string[],
  rows: CellValue[][],
  opts: TxtFormatOptions,
  encoding: string
): string {
  const charset =
    encoding === "utf-8" || encoding === "utf-8-bom"
      ? "UTF-8"
      : encoding === "utf-16le" || encoding === "utf-16be"
      ? "UTF-16"
      : encoding.toUpperCase();
  const lines: string[] = [
    "<!DOCTYPE html>",
    "<html>",
    "<head>",
    `<meta charset="${charset}">`,
    "<style>",
    "table{",
    "border-collapse: collapse;",
    "width: 100%;",
    "}",
    "th, td{",
    "text-align: left;",
    "padding: 8px;",
    "}",
    "tr:nth-child(even){",
    "background-color: #fafafa;",
    "}",
    "th{",
    "background-color: #7799AA;",
    "color: white;",
    "}",
    "</style>",
    "</head>",
    "<body>",
    "<table>",
  ];

  if (opts.includeHeaders) {
    lines.push(`<tr>${headers.map((h) => `<th>${escapeHtml(h)}</th>`).join("")}</tr>`);
  }
  for (const row of rows) {
    lines.push(
      `<tr>${row
        .map((cell) => `<td>${escapeHtml(formatTxtCellValue(cell, opts))}</td>`)
        .join("")}</tr>`
    );
  }

  lines.push("</table>", "</body>", "</html>");
  return lines.join("\r\n") + "\r\n";
}

function buildSqlContent(
  dbKind: ConnectionProfile["dbKind"],
  database: string,
  schema: string | null | undefined,
  tableName: string,
  headers: string[],
  rows: CellValue[][],
  includeColumnNames: boolean
): string {
  const target = formatQualifiedTable(dbKind, database, schema, tableName);
  const colsClause = includeColumnNames
    ? ` (${headers.map((h) => quoteIdentifier(dbKind, h)).join(", ")})`
    : "";

  const lines: string[] = [];
  for (const row of rows) {
    const vals = row.map((cell) => {
      if (cell === null || cell === undefined) return "NULL";
      if (typeof cell === "number") return Number.isFinite(cell) ? String(cell) : "NULL";
      if (typeof cell === "boolean") {
        return dbKind === "postgres"
          ? cell
            ? "TRUE"
            : "FALSE"
          : cell
          ? "1"
          : "0";
      }
      const str = typeof cell === "object" ? JSON.stringify(cell) : cell;
      return escapeSqlLiteral(str, dbKind);
    });
    lines.push(`INSERT INTO ${target}${colsClause} VALUES (${vals.join(", ")});`);
  }

  return lines.length > 0 ? lines.join("\r\n") + "\r\n" : "";
}

export function ExportWizardModal({
  open,
  profile,
  database,
  schema,
  availableObjects,
  initialSelectedNames,
  onClose,
}: ExportWizardModalProps) {
  const { language, connectionStates, appendLog } = useWorkbenchStore();
  const isEn = language === "en";
  const isDemo = connectionStates[profile.id] === "demo";

  const [step, setStep] = useState<1 | 2 | 3 | 4 | 5>(1);
  const [format, setFormat] = useState<ExportFormat>("txt");
  const [defaultDir, setDefaultDir] = useState("");

  // Step 2: selected tables/views & output file paths
  const [selectedMap, setSelectedMap] = useState<Record<string, boolean>>({});
  const [outputPaths, setOutputPaths] = useState<Record<string, string>>({});
  const [selectMenuOpen, setSelectMenuOpen] = useState(false);
  const selectMenuRef = useRef<HTMLDivElement>(null);

  // Advanced dialog (Step 2)
  const [advancedOpen, setAdvancedOpen] = useState(false);
  const [encoding, setEncoding] = useState<string>("utf-8");
  const [addTimestamp, setAddTimestamp] = useState(false);
  const [timestampPattern, setTimestampPattern] = useState<TimestampPattern>("YYYYMMDD");

  // Step 3: columns per object
  const [activeColumnTable, setActiveColumnTable] = useState<string>("");
  const [columnsByTable, setColumnsByTable] = useState<Record<string, ColumnInfo[]>>({});
  const [columnsLoading, setColumnsLoading] = useState(false);
  const [allColumnsFlag, setAllColumnsFlag] = useState<Record<string, boolean>>({});
  const [selectedColumnsByTable, setSelectedColumnsByTable] = useState<Record<string, string[]>>({});

  // Step 4: TXT / CSV / JSON / XML additional options
  const [appendMode, setAppendMode] = useState(false);
  const [continueOnError, setContinueOnError] = useState(true);
  const [jsonLegacyRecords, setJsonLegacyRecords] = useState(false);
  const [xmlUseAttributes, setXmlUseAttributes] = useState(false);
  const [txtOptions, setTxtOptions] = useState<TxtFormatOptions>({
    includeHeaders: true,
    recordSeparator: "CRLF",
    fieldDelimiter: "TAB",
    textQualifier: '"',
    blankIfZero: false,
    zeroPadDate: false,
    dateOrder: "DMY",
    dateSeparator: "/",
    timeSeparator: ":",
    decimalSymbol: ".",
    binaryEncoding: "Base64",
  });

  // Step 5: execution progress
  const [running, setRunning] = useState(false);
  const [finished, setFinished] = useState(false);
  const [progressTable, setProgressTable] = useState("");
  const [progressTotal, setProgressTotal] = useState(0);
  const [progressProcessed, setProgressProcessed] = useState(0);
  const [progressElapsed, setProgressElapsed] = useState("00:00:00");
  const [logs, setLogs] = useState<string[]>([]);
  const logEndRef = useRef<HTMLDivElement>(null);

  // Initialize state when opened
  useEffect(() => {
    if (!open) return;
    let cancelled = false;

    setStep(1);
    setFormat("txt");
    setSelectMenuOpen(false);
    setAdvancedOpen(false);
    setRunning(false);
    setFinished(false);
    setProgressTable("");
    setProgressTotal(0);
    setProgressProcessed(0);
    setProgressElapsed("00:00:00");
    setLogs([]);
    setColumnsByTable({});
    setAllColumnsFlag({});
    setSelectedColumnsByTable({});

    const initialSet = new Set(initialSelectedNames);
    const nextSelected: Record<string, boolean> = {};
    for (const obj of availableObjects) {
      nextSelected[obj.name] = initialSet.has(obj.name);
    }
    setSelectedMap(nextSelected);
    setActiveColumnTable(initialSelectedNames[0] || availableObjects[0]?.name || "");

    const applyDir = (dir: string) => {
      if (cancelled) return;
      setDefaultDir(dir);
      const nextPaths: Record<string, string> = {};
      for (const obj of availableObjects) {
        if (initialSet.has(obj.name)) {
          nextPaths[obj.name] = joinDirAndFile(dir, `${obj.name}.txt`);
        }
      }
      setOutputPaths(nextPaths);
    };

    void tauriApi
      .getDefaultExportDir()
      .then((dir) => applyDir(dir))
      .catch(() => applyDir(""));

    return () => {
      cancelled = true;
    };
  }, [open, availableObjects, initialSelectedNames]);

  useEffect(() => {
    const onPointerDown = (e: MouseEvent) => {
      if (selectMenuRef.current && !selectMenuRef.current.contains(e.target as Node)) {
        setSelectMenuOpen(false);
      }
    };
    if (selectMenuOpen) {
      window.addEventListener("mousedown", onPointerDown);
      return () => window.removeEventListener("mousedown", onPointerDown);
    }
  }, [selectMenuOpen]);

  useEffect(() => {
    logEndRef.current?.scrollIntoView({ block: "end" });
  }, [logs]);

  const selectedObjects = useMemo(
    () => availableObjects.filter((obj) => selectedMap[obj.name]),
    [availableObjects, selectedMap]
  );

  // Keep activeColumnTable valid when entering Step 3
  useEffect(() => {
    if (step !== 3) return;
    if (selectedObjects.length === 0) return;
    if (!selectedObjects.some((o) => o.name === activeColumnTable)) {
      setActiveColumnTable(selectedObjects[0].name);
    }
  }, [step, selectedObjects, activeColumnTable]);

  // Lazy-load columns for the active table in Step 3
  useEffect(() => {
    if (!open || step !== 3 || !activeColumnTable) return;
    if (columnsByTable[activeColumnTable]) return;

    let cancelled = false;
    setColumnsLoading(true);

    const loadCols = async () => {
      try {
        if (isDemo) {
          if (!cancelled) {
            setColumnsByTable((prev) => ({ ...prev, [activeColumnTable]: [] }));
            setAllColumnsFlag((prev) => ({ ...prev, [activeColumnTable]: true }));
          }
          return;
        }
        const cols = await tauriApi.listColumns(
          profile.id,
          database,
          schema,
          activeColumnTable
        );
        if (cancelled) return;
        setColumnsByTable((prev) => ({ ...prev, [activeColumnTable]: cols }));
        setAllColumnsFlag((prev) =>
          activeColumnTable in prev ? prev : { ...prev, [activeColumnTable]: true }
        );
        setSelectedColumnsByTable((prev) =>
          activeColumnTable in prev
            ? prev
            : { ...prev, [activeColumnTable]: cols.map((c) => c.name) }
        );
      } catch {
        if (!cancelled) {
          setColumnsByTable((prev) => ({ ...prev, [activeColumnTable]: [] }));
        }
      } finally {
        if (!cancelled) setColumnsLoading(false);
      }
    };

    void loadCols();
    return () => {
      cancelled = true;
    };
  }, [open, step, activeColumnTable, columnsByTable, isDemo, profile.id, database, schema]);

  if (!open) return null;

  const activeExt = format;
  const activeFilterName =
    format === "csv"
      ? "CSV File"
      : format === "json"
      ? "JSON File"
      : format === "xml"
      ? "XML File"
      : format === "html"
      ? "HTML File"
      : format === "sql"
      ? "SQL File"
      : "Text File";

  const canGoNext =
    step === 1
      ? true
      : step === 2
      ? selectedObjects.length > 0 &&
        selectedObjects.every((o) => Boolean((outputPaths[o.name] || "").trim()))
      : step === 3
      ? selectedObjects.length > 0
      : step === 4
      ? true
      : false;

  const replacePathExt = (p: string, ext: string) => {
    const dotIdx = p.lastIndexOf(".");
    const sepIdx = Math.max(p.lastIndexOf("/"), p.lastIndexOf("\\"));
    if (dotIdx > sepIdx) return `${p.slice(0, dotIdx)}.${ext}`;
    return `${p}.${ext}`;
  };

  const handleFormatChange = (nextFormat: ExportFormat) => {
    setFormat(nextFormat);
    const nextExt = nextFormat;
    setOutputPaths((prev) => {
      const next: Record<string, string> = {};
      for (const [k, v] of Object.entries(prev)) {
        next[k] = v ? replacePathExt(v, nextExt) : v;
      }
      return next;
    });
  };

  const handleToggleObject = (name: string, checked: boolean) => {
    setSelectedMap((prev) => ({ ...prev, [name]: checked }));
    if (checked && !outputPaths[name]) {
      setOutputPaths((prev) => ({
        ...prev,
        [name]: joinDirAndFile(defaultDir, `${name}.${activeExt}`),
      }));
    }
  };

  const handleSelectAllObjects = () => {
    const nextSel: Record<string, boolean> = {};
    const nextPaths = { ...outputPaths };
    for (const obj of availableObjects) {
      nextSel[obj.name] = true;
      if (!nextPaths[obj.name]) {
        nextPaths[obj.name] = joinDirAndFile(defaultDir, `${obj.name}.${activeExt}`);
      }
    }
    setSelectedMap(nextSel);
    setOutputPaths(nextPaths);
    setSelectMenuOpen(false);
  };

  const handleDeselectAllObjects = () => {
    const nextSel: Record<string, boolean> = {};
    for (const obj of availableObjects) {
      nextSel[obj.name] = false;
    }
    setSelectedMap(nextSel);
    setSelectMenuOpen(false);
  };

  const handleExportSelectedToSameFile = async () => {
    setSelectMenuOpen(false);
    if (selectedObjects.length === 0) return;
    const picked = await tauriApi.pickSavePath(
      `${database || selectedObjects[0].name}.${activeExt}`,
      activeFilterName,
      [activeExt]
    );
    if (!picked) return;
    setOutputPaths((prev) => {
      const next = { ...prev };
      for (const obj of selectedObjects) {
        next[obj.name] = picked;
      }
      return next;
    });
  };

  const handleExportSelectedToSameFolder = async () => {
    setSelectMenuOpen(false);
    if (selectedObjects.length === 0) return;
    const folder = await tauriApi.pickFolderPath();
    if (!folder) return;
    setDefaultDir(folder);
    setOutputPaths((prev) => {
      const next = { ...prev };
      for (const obj of selectedObjects) {
        next[obj.name] = joinDirAndFile(folder, `${obj.name}.${activeExt}`);
      }
      return next;
    });
  };

  const handleBrowseObjectPath = async (objName: string) => {
    const current = outputPaths[objName] || `${objName}.${activeExt}`;
    const defaultName = current.split(/[\\/]/).pop() || `${objName}.${activeExt}`;
    const picked = await tauriApi.pickSavePath(defaultName, activeFilterName, [activeExt]);
    if (picked) {
      setOutputPaths((prev) => ({ ...prev, [objName]: picked }));
      setSelectedMap((prev) => ({ ...prev, [objName]: true }));
    }
  };

  const pushLog = (line: string) => {
    setLogs((prev) => [...prev, line]);
  };

  const handleStartExport = async () => {
    if (running || selectedObjects.length === 0) return;
    setRunning(true);
    setFinished(false);
    setLogs([]);
    setProgressTotal(0);
    setProgressProcessed(0);
    setProgressElapsed("00:00:00");

    const startedAt = Date.now();
    const timer = window.setInterval(() => {
      setProgressElapsed(formatElapsed(Date.now() - startedAt));
    }, 250);

    pushLog("[EXP] Export start");
    pushLog(
      format === "csv"
        ? "[EXP] Export Format - CSV file"
        : format === "json"
        ? "[EXP] Export Format - JSON file"
        : format === "xml"
        ? "[EXP] Export Format - XML file"
        : format === "html"
        ? "[EXP] Export Format - HTML file"
        : format === "sql"
        ? "[EXP] Export Format - SQL script file"
        : "[EXP] Export Format - Text file"
    );
    pushLog("[EXP] Getting and Exporting data ...");

    const writtenPathsInRun = new Set<string>();
    let totalRowsExported = 0;
    let hadError = false;

    try {
      for (const obj of selectedObjects) {
        setProgressTable(obj.name);
        pushLog(`[EXP] Export table [${obj.name}]`);

        const rawPath = (
          outputPaths[obj.name] || joinDirAndFile(defaultDir, `${obj.name}.${activeExt}`)
        ).trim();
        const finalPath = addTimestamp ? applyTimestampToPath(rawPath, timestampPattern) : rawPath;
        const shouldAppend =
          format === "html" ? false : appendMode || writtenPathsInRun.has(finalPath);

        try {
          let headers: string[] = [];
          let rows: CellValue[][] = [];

          if (isDemo) {
            pushLog(`[EXP] Demo mode: no live database rows for [${obj.name}]`);
          } else {
            const useAllCols = allColumnsFlag[obj.name] !== false;
            const pickedCols = selectedColumnsByTable[obj.name];
            const selectExpr =
              !useAllCols && pickedCols && pickedCols.length > 0
                ? pickedCols.map((c) => quoteIdentifier(profile.dbKind, c)).join(", ")
                : "*";
            const qualified = formatQualifiedTable(profile.dbKind, database, schema, obj.name);
            const result = await tauriApi.executeQuery(
              profile.id,
              database,
              schema,
              `SELECT ${selectExpr} FROM ${qualified}`
            );
            headers = result.columns.map((c) => c.name);
            rows = result.rows;
          }

          totalRowsExported += rows.length;
          setProgressTotal(totalRowsExported);
          setProgressProcessed(totalRowsExported);

          const effectiveOpts: TxtFormatOptions =
            format === "csv"
              ? { ...txtOptions, fieldDelimiter: "," }
              : txtOptions;

          const content =
            format === "json"
              ? buildJsonContent(headers, rows, txtOptions, jsonLegacyRecords)
              : format === "xml"
              ? buildXmlContent(headers, rows, txtOptions, encoding, xmlUseAttributes)
              : format === "html"
              ? buildHtmlContent(headers, rows, txtOptions, encoding)
              : format === "sql"
              ? buildSqlContent(
                  profile.dbKind,
                  database,
                  schema,
                  obj.name,
                  headers,
                  rows,
                  txtOptions.includeHeaders
                )
              : buildTxtContent(headers, rows, effectiveOpts);
          await tauriApi.writeExportFile(finalPath, content, encoding, shouldAppend);
          writtenPathsInRun.add(finalPath);
          pushLog(`[EXP] Export to - ${finalPath}`);
        } catch (err) {
          hadError = true;
          pushLog(`[EXP] Error exporting [${obj.name}]: ${String(err)}`);
          if (!continueOnError) {
            throw err;
          }
        }
      }

      const elapsed = formatElapsed(Date.now() - startedAt);
      setProgressElapsed(elapsed);
      pushLog(hadError ? "[EXP] Finished with errors" : "[EXP] Finished successfully");
      setFinished(true);
      appendLog({
        level: hadError ? "warn" : "info",
        profileName: profile.name,
        message: isEn
          ? `Export wizard completed (${selectedObjects.length} objects, ${totalRowsExported} rows)`
          : `匯出精靈已完成（${selectedObjects.length} 個物件，${totalRowsExported} 筆資料）`,
      });
    } catch (err) {
      const elapsed = formatElapsed(Date.now() - startedAt);
      setProgressElapsed(elapsed);
      pushLog(`[EXP] Export aborted: ${String(err)}`);
      appendLog({
        level: "error",
        profileName: profile.name,
        message: isEn ? `Export wizard failed: ${String(err)}` : `匯出精靈失敗：${String(err)}`,
      });
    } finally {
      window.clearInterval(timer);
      setRunning(false);
    }
  };

  const activeCols = columnsByTable[activeColumnTable] ?? [];
  const activeUseAllCols = allColumnsFlag[activeColumnTable] !== false;
  const activePickedColSet = new Set(
    selectedColumnsByTable[activeColumnTable] ?? activeCols.map((c) => c.name)
  );

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4">
      <div className="flex h-[min(700px,90vh)] w-full max-w-[780px] flex-col rounded-md border border-[#cbd5e1] bg-white shadow-2xl text-xs text-[#1f2329]">
        {/* Header */}
        <div className="flex items-center justify-between border-b border-[#e2e8f0] px-4 py-2.5">
          <span className="font-semibold text-[13px]">
            {isEn ? "Export Wizard" : "匯出精靈"}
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
              <p className="mb-4 text-[13px] text-[#2563eb]">
                {isEn
                  ? "This wizard lets you specify details of the data to export. Which export format do you want to use?"
                  : "精靈可以讓你指定匯出資料的細節。你要使用哪一種匯出格式？"}
              </p>
              <div className="mb-2 text-[11px] font-medium">
                {isEn ? "Export format:" : "匯出格式:"}
              </div>
              <div className="space-y-2 pl-1">
                {FORMAT_OPTIONS.map((opt) => (
                  <label
                    key={opt.id}
                    className={`flex items-center gap-2 ${
                      opt.supported ? "cursor-pointer" : "cursor-not-allowed opacity-45"
                    }`}
                  >
                    <input
                      type="radio"
                      name="export-format"
                      checked={format === opt.id}
                      disabled={!opt.supported}
                      onChange={() => handleFormatChange(opt.id)}
                    />
                    <span>{isEn ? opt.labelEn : opt.labelZh}</span>
                    {!opt.supported && (
                      <span className="rounded bg-[#f1f5f9] px-1.5 py-0.5 text-[9px] text-[#64748b]">
                        {isEn ? "Coming soon" : "即將推出"}
                      </span>
                    )}
                  </label>
                ))}
              </div>
            </>
          )}

          {step === 2 && (
            <>
              <p className="mb-3 text-[13px] text-[#2563eb]">
                {isEn
                  ? "You can select export files and define some additional options."
                  : "你可以選取匯出檔案並定義一些附加選項。"}
              </p>
              <div className="flex min-h-0 flex-1 flex-col overflow-hidden rounded border border-[#cbd5e1]">
                <div className="grid grid-cols-[32px_28px_180px_1fr] border-b border-[#cbd5e1] bg-[#f4f6f9] text-[11px] font-medium text-[#334155]">
                  <div className="border-r border-[#e2e8f0] px-2 py-1" />
                  <div className="border-r border-[#e2e8f0] px-2 py-1" />
                  <div className="border-r border-[#e2e8f0] px-2 py-1">
                    {isEn ? "Source" : "來源"}
                  </div>
                  <div className="px-2 py-1">{isEn ? "Export to" : "匯出至"}</div>
                </div>
                <div className="min-h-0 flex-1 overflow-y-auto">
                  {availableObjects.map((obj) => {
                    const checked = Boolean(selectedMap[obj.name]);
                    return (
                      <div
                        key={`${obj.kind}-${obj.name}`}
                        className="grid grid-cols-[32px_28px_180px_1fr] items-center border-b border-[#e2e8f0] text-[11px] hover:bg-[#f8fafc]"
                      >
                        <div className="flex items-center justify-center border-r border-[#e2e8f0] py-1">
                          <input
                            type="checkbox"
                            checked={checked}
                            onChange={(e) => handleToggleObject(obj.name, e.target.checked)}
                          />
                        </div>
                        <div className="flex items-center justify-center border-r border-[#e2e8f0] py-1">
                          {obj.kind === "view" ? (
                            <Eye className="h-3.5 w-3.5 text-[#0284c7]" />
                          ) : (
                            <Table2 className="h-3.5 w-3.5 text-[#2563eb]" />
                          )}
                        </div>
                        <div
                          className="truncate border-r border-[#e2e8f0] px-2 py-1 font-mono"
                          title={obj.name}
                        >
                          {obj.name}
                        </div>
                        <div className="flex items-center gap-1 px-1.5 py-0.5">
                          <input
                            type="text"
                            value={outputPaths[obj.name] ?? ""}
                            onChange={(e) => {
                              const val = e.target.value;
                              setOutputPaths((prev) => ({ ...prev, [obj.name]: val }));
                              if (val.trim()) {
                                setSelectedMap((prev) => ({ ...prev, [obj.name]: true }));
                              }
                            }}
                            placeholder={checked ? joinDirAndFile(defaultDir, `${obj.name}.${activeExt}`) : ""}
                            className="h-6 min-w-0 flex-1 rounded border border-transparent bg-transparent px-1.5 font-mono text-[11px] outline-none focus:border-[#2563eb] focus:bg-white"
                          />
                          <button
                            type="button"
                            onClick={() => void handleBrowseObjectPath(obj.name)}
                            title={isEn ? "Browse..." : "瀏覽..."}
                            className="flex h-6 w-6 flex-shrink-0 items-center justify-center rounded border border-[#cbd5e1] bg-[#f8f9fb] hover:bg-[#eff6ff]"
                          >
                            <MoreHorizontal className="h-3.5 w-3.5" />
                          </button>
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>

              <div className="mt-3 flex items-center justify-between">
                <div className="relative flex" ref={selectMenuRef}>
                  <button
                    type="button"
                    onClick={handleSelectAllObjects}
                    className="h-7 rounded-l border border-[#cbd5e1] bg-[#f8f9fb] px-4 hover:bg-[#eff6ff]"
                  >
                    {isEn ? "Select All" : "全選"}
                  </button>
                  <button
                    type="button"
                    onClick={() => setSelectMenuOpen((o) => !o)}
                    className="flex h-7 w-7 items-center justify-center rounded-r border border-l-0 border-[#cbd5e1] bg-[#f8f9fb] hover:bg-[#eff6ff]"
                  >
                    <ChevronDown className="h-3.5 w-3.5" />
                  </button>
                  {selectMenuOpen && (
                    <div className="absolute bottom-full left-0 z-50 mb-1 min-w-[210px] rounded border border-[#cbd5e1] bg-white py-1 shadow-xl text-[11px]">
                      <button
                        type="button"
                        onClick={handleSelectAllObjects}
                        className="block w-full px-3 py-1.5 text-left hover:bg-[#eff6ff] hover:text-[#1d4ed8]"
                      >
                        {isEn ? "Select All" : "全選"}
                      </button>
                      <button
                        type="button"
                        onClick={handleDeselectAllObjects}
                        className="block w-full px-3 py-1.5 text-left hover:bg-[#eff6ff] hover:text-[#1d4ed8]"
                      >
                        {isEn ? "Deselect All" : "取消全選"}
                      </button>
                      <div className="my-1 border-t border-[#e5e7eb]" />
                      <button
                        type="button"
                        disabled={selectedObjects.length === 0}
                        onClick={() => void handleExportSelectedToSameFile()}
                        className="block w-full px-3 py-1.5 text-left hover:bg-[#eff6ff] hover:text-[#1d4ed8] disabled:opacity-40"
                      >
                        {isEn
                          ? "Export selected to the same file..."
                          : "匯出已選取的到相同檔案..."}
                      </button>
                      <button
                        type="button"
                        disabled={selectedObjects.length === 0}
                        onClick={() => void handleExportSelectedToSameFolder()}
                        className="block w-full px-3 py-1.5 text-left hover:bg-[#eff6ff] hover:text-[#1d4ed8] disabled:opacity-40"
                      >
                        {isEn
                          ? "Export selected to the same folder..."
                          : "匯出已選取的到相同資料夾..."}
                      </button>
                    </div>
                  )}
                </div>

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

          {step === 3 && (
            <>
              <p className="mb-3 text-[13px] text-[#2563eb]">
                {isEn
                  ? "You can choose which columns to export."
                  : "你可以選擇匯出哪些欄。"}
              </p>
              <div className="mb-3 flex items-center gap-3">
                <label className="w-24 text-[11px] font-medium">
                  {isEn ? "Source Table:" : "來源資料表:"}
                </label>
                <select
                  value={activeColumnTable}
                  onChange={(e) => setActiveColumnTable(e.target.value)}
                  className="h-7 flex-1 rounded border border-[#cbd5e1] bg-white px-2 font-mono text-[11px]"
                >
                  {selectedObjects.map((o) => (
                    <option key={o.name} value={o.name}>
                      {o.name}
                    </option>
                  ))}
                </select>
              </div>

              <div className="mb-1.5 text-[11px] font-medium">
                {isEn ? "Available Columns:" : "可用欄位:"}
              </div>
              <div className="min-h-0 flex-1 overflow-y-auto rounded border border-[#cbd5e1] p-2">
                {columnsLoading ? (
                  <div className="flex h-full items-center justify-center gap-2 text-[#64748b]">
                    <Loader2 className="h-4 w-4 animate-spin" />
                    <span>{isEn ? "Loading columns..." : "載入欄位中..."}</span>
                  </div>
                ) : activeCols.length === 0 ? (
                  <div className="p-2 text-[#64748b]">
                    {isEn
                      ? "All columns will be exported."
                      : "將匯出全部欄位。"}
                  </div>
                ) : (
                  <div className="space-y-1">
                    {activeCols.map((col) => {
                      const checked = activeUseAllCols || activePickedColSet.has(col.name);
                      return (
                        <label
                          key={col.name}
                          className={`flex items-center gap-2 rounded px-1.5 py-0.5 ${
                            activeUseAllCols
                              ? "cursor-not-allowed opacity-60"
                              : "cursor-pointer hover:bg-[#f1f5f9]"
                          }`}
                        >
                          <input
                            type="checkbox"
                            disabled={activeUseAllCols}
                            checked={checked}
                            onChange={(e) => {
                              setSelectedColumnsByTable((prev) => {
                                const current = new Set(
                                  prev[activeColumnTable] ?? activeCols.map((c) => c.name)
                                );
                                if (e.target.checked) current.add(col.name);
                                else current.delete(col.name);
                                return {
                                  ...prev,
                                  [activeColumnTable]: activeCols
                                    .map((c) => c.name)
                                    .filter((n) => current.has(n)),
                                };
                              });
                            }}
                          />
                          <span className="font-mono text-[11px]">{col.name}</span>
                        </label>
                      );
                    })}
                  </div>
                )}
              </div>

              <div className="mt-3 flex items-center gap-2">
                <button
                  type="button"
                  disabled={activeUseAllCols || activeCols.length === 0}
                  onClick={() =>
                    setSelectedColumnsByTable((prev) => ({
                      ...prev,
                      [activeColumnTable]: activeCols.map((c) => c.name),
                    }))
                  }
                  className="h-7 rounded border border-[#cbd5e1] bg-[#f8f9fb] px-4 hover:bg-[#eff6ff] disabled:opacity-40"
                >
                  {isEn ? "Select All" : "全選"}
                </button>
                <button
                  type="button"
                  disabled={activeUseAllCols || activeCols.length === 0}
                  onClick={() =>
                    setSelectedColumnsByTable((prev) => ({
                      ...prev,
                      [activeColumnTable]: [],
                    }))
                  }
                  className="h-7 rounded border border-[#cbd5e1] bg-[#f8f9fb] px-4 hover:bg-[#eff6ff] disabled:opacity-40"
                >
                  {isEn ? "Deselect All" : "取消全選"}
                </button>
                <label className="ml-2 flex cursor-pointer items-center gap-1.5">
                  <input
                    type="checkbox"
                    checked={activeUseAllCols}
                    onChange={(e) => {
                      const useAll = e.target.checked;
                      setAllColumnsFlag((prev) => ({ ...prev, [activeColumnTable]: useAll }));
                      if (!useAll && !(activeColumnTable in selectedColumnsByTable)) {
                        setSelectedColumnsByTable((prev) => ({
                          ...prev,
                          [activeColumnTable]: activeCols.map((c) => c.name),
                        }));
                      }
                    }}
                  />
                  <span>{isEn ? "All Columns" : "全部欄位"}</span>
                </label>
              </div>
            </>
          )}

          {step === 4 && (
            <>
              <p className="mb-3 text-[13px] text-[#2563eb]">
                {isEn
                  ? "You can define some additional options."
                  : "你可以定義一些附加的選項。"}
              </p>

              <div className="space-y-3 overflow-y-auto pr-1">
                <div className="space-y-1.5">
                  {format !== "html" && (
                    <label className="flex cursor-pointer items-center gap-2">
                      <input
                        type="checkbox"
                        checked={appendMode}
                        onChange={(e) => setAppendMode(e.target.checked)}
                      />
                      <span>{isEn ? "Append" : "附加"}</span>
                    </label>
                  )}
                  <label className="flex cursor-pointer items-center gap-2">
                    <input
                      type="checkbox"
                      checked={continueOnError}
                      onChange={(e) => setContinueOnError(e.target.checked)}
                    />
                    <span>{isEn ? "Continue on error" : "遇到錯誤時繼續"}</span>
                  </label>
                </div>

                {/* File Format */}
                <div className="space-y-2">
                  <div className="font-semibold text-[11px]">
                    {isEn ? "File Format" : "檔案格式"}
                  </div>
                  {format === "json" ? (
                    <label className="flex cursor-pointer items-center gap-2">
                      <input
                        type="checkbox"
                        checked={jsonLegacyRecords}
                        onChange={(e) => setJsonLegacyRecords(e.target.checked)}
                      />
                      <span>
                        {isEn
                          ? 'Export as legacy format (with "RECORDS" key)'
                          : '匯出為舊格式（使用 "RECORDS" 鍵）'}
                      </span>
                    </label>
                  ) : format === "xml" ? (
                    <label className="flex cursor-pointer items-center gap-2">
                      <input
                        type="checkbox"
                        checked={xmlUseAttributes}
                        onChange={(e) => setXmlUseAttributes(e.target.checked)}
                      />
                      <span>
                        {isEn
                          ? "Use attributes format in XML"
                          : "在 XML 中使用屬性格式"}
                      </span>
                    </label>
                  ) : format === "html" || format === "sql" ? (
                    <label className="flex cursor-pointer items-center gap-2">
                      <input
                        type="checkbox"
                        checked={txtOptions.includeHeaders}
                        onChange={(e) =>
                          setTxtOptions((prev) => ({
                            ...prev,
                            includeHeaders: e.target.checked,
                          }))
                        }
                      />
                      <span>{isEn ? "Include column titles" : "包含欄的標題"}</span>
                    </label>
                  ) : (
                    <>
                      <label className="flex cursor-pointer items-center gap-2">
                        <input
                          type="checkbox"
                          checked={txtOptions.includeHeaders}
                          onChange={(e) =>
                            setTxtOptions((prev) => ({
                              ...prev,
                              includeHeaders: e.target.checked,
                            }))
                          }
                        />
                        <span>{isEn ? "Include column titles" : "包含欄的標題"}</span>
                      </label>
                      <div className="grid max-w-[300px] grid-cols-[120px_1fr] items-center gap-y-2">
                        <span>{isEn ? "Record Delimiter:" : "記錄分隔符號:"}</span>
                        <select
                          value={txtOptions.recordSeparator}
                          onChange={(e) =>
                            setTxtOptions((prev) => ({
                              ...prev,
                              recordSeparator: e.target.value as RecordSeparator,
                            }))
                          }
                          className="h-6 rounded border border-[#cbd5e1] bg-white px-2 text-[11px]"
                        >
                          <option value="CRLF">CRLF</option>
                          <option value="LF">LF</option>
                          <option value="CR">CR</option>
                        </select>

                        {format === "txt" && (
                          <>
                            <span>{isEn ? "Field Delimiter:" : "欄位分隔符號:"}</span>
                            <select
                              value={txtOptions.fieldDelimiter}
                              onChange={(e) =>
                                setTxtOptions((prev) => ({
                                  ...prev,
                                  fieldDelimiter: e.target.value as FieldDelimiter,
                                }))
                              }
                              className="h-6 rounded border border-[#cbd5e1] bg-white px-2 text-[11px]"
                            >
                              <option value="TAB">{isEn ? "Tab" : "定位點"}</option>
                              <option value=",">,</option>
                              <option value=";">;</option>
                              <option value=" ">{isEn ? "Space" : "空白"}</option>
                              <option value="|">|</option>
                            </select>
                          </>
                        )}

                        <span>{isEn ? "Text Qualifier:" : "文字辨識符號:"}</span>
                        <select
                          value={txtOptions.textQualifier}
                          onChange={(e) =>
                            setTxtOptions((prev) => ({
                              ...prev,
                              textQualifier: e.target.value as TextQualifier,
                            }))
                          }
                          className="h-6 rounded border border-[#cbd5e1] bg-white px-2 text-[11px]"
                        >
                          <option value='"'>"</option>
                          <option value="'">'</option>
                          <option value="">{isEn ? "None" : "無"}</option>
                        </select>
                      </div>
                    </>
                  )}
                </div>

                {/* Data Format */}
                {format !== "sql" && (
                <div className="space-y-2">
                  <div className="font-semibold text-[11px]">
                    {isEn ? "Data Format" : "資料格式"}
                  </div>
                  {format !== "json" && format !== "xml" && format !== "html" && (
                    <label className="flex cursor-pointer items-center gap-2">
                      <input
                        type="checkbox"
                        checked={txtOptions.blankIfZero}
                        onChange={(e) =>
                          setTxtOptions((prev) => ({ ...prev, blankIfZero: e.target.checked }))
                        }
                      />
                      <span>{isEn ? "Blank if zero" : "如果零，留空白"}</span>
                    </label>
                  )}
                  <label className="flex cursor-pointer items-center gap-2">
                    <input
                      type="checkbox"
                      checked={txtOptions.zeroPadDate}
                      onChange={(e) =>
                        setTxtOptions((prev) => ({ ...prev, zeroPadDate: e.target.checked }))
                      }
                    />
                    <span>{isEn ? "Zero-padding date" : "零填補日期"}</span>
                  </label>
                  <div className="grid max-w-[300px] grid-cols-[120px_1fr] items-center gap-y-2">
                    <span>{isEn ? "Date Order:" : "日期排序:"}</span>
                    <select
                      value={txtOptions.dateOrder}
                      onChange={(e) =>
                        setTxtOptions((prev) => ({
                          ...prev,
                          dateOrder: e.target.value as DateOrder,
                        }))
                      }
                      className="h-6 rounded border border-[#cbd5e1] bg-white px-2 text-[11px]"
                    >
                      <option value="DMY">DMY</option>
                      <option value="YMD">YMD</option>
                      <option value="MDY">MDY</option>
                    </select>

                    <span>{isEn ? "Date Delimiter:" : "日期分隔符號:"}</span>
                    <input
                      type="text"
                      value={txtOptions.dateSeparator}
                      onChange={(e) =>
                        setTxtOptions((prev) => ({ ...prev, dateSeparator: e.target.value }))
                      }
                      className="h-6 rounded border border-[#cbd5e1] bg-white px-2 font-mono text-[11px]"
                    />

                    <span>{isEn ? "Time Delimiter:" : "時間分隔符號:"}</span>
                    <input
                      type="text"
                      value={txtOptions.timeSeparator}
                      onChange={(e) =>
                        setTxtOptions((prev) => ({ ...prev, timeSeparator: e.target.value }))
                      }
                      className="h-6 rounded border border-[#cbd5e1] bg-white px-2 font-mono text-[11px]"
                    />

                    <span>{isEn ? "Decimal Symbol:" : "小數點符號:"}</span>
                    <input
                      type="text"
                      value={txtOptions.decimalSymbol}
                      onChange={(e) =>
                        setTxtOptions((prev) => ({ ...prev, decimalSymbol: e.target.value }))
                      }
                      className="h-6 rounded border border-[#cbd5e1] bg-white px-2 font-mono text-[11px]"
                    />

                    <span>{isEn ? "Binary Encoding:" : "二進位資料編碼:"}</span>
                    <select
                      value={txtOptions.binaryEncoding}
                      onChange={(e) =>
                        setTxtOptions((prev) => ({
                          ...prev,
                          binaryEncoding: e.target.value as BinaryEncoding,
                        }))
                      }
                      className="h-6 rounded border border-[#cbd5e1] bg-white px-2 text-[11px]"
                    >
                      <option value="Base64">Base64</option>
                      <option value="Hex">Hex</option>
                    </select>
                  </div>
                </div>
                )}
              </div>
            </>
          )}

          {step === 5 && (
            <>
              <p className="mb-3 text-[13px] text-[#2563eb]">
                {isEn
                  ? "We have collected all the information needed to export your data. Click [Start] to begin exporting."
                  : "我們已收集精靈匯出資料時所需的全部資訊。點選 [開始] 按鈕開始匯出。"}
              </p>

              <div className="mb-3 grid grid-cols-[100px_1fr] gap-y-1 text-[11px]">
                <span className="text-[#64748b]">
                  {isEn ? "Source Table:" : "來源資料表:"}
                </span>
                <span className="font-mono">
                  {progressTable || selectedObjects.map((o) => o.name).join(", ")}
                </span>
                <span className="text-[#64748b]">{isEn ? "Total:" : "總計:"}</span>
                <span className="font-mono">{logs.length > 0 ? progressTotal : ""}</span>
                <span className="text-[#64748b]">{isEn ? "Processed:" : "已處理:"}</span>
                <span className="font-mono">{logs.length > 0 ? progressProcessed : ""}</span>
                <span className="text-[#64748b]">{isEn ? "Time:" : "時間:"}</span>
                <span className="font-mono">{logs.length > 0 ? progressElapsed : ""}</span>
              </div>

              <div className="min-h-0 flex-1 overflow-y-auto rounded border border-[#cbd5e1] bg-[#f8f9fb] p-2.5 font-mono text-[11px] leading-relaxed">
                {logs.map((line, i) => (
                  <div key={i}>{line}</div>
                ))}
                <div ref={logEndRef} />
              </div>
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
                onClick={() => setStep((s) => Math.max(1, s - 1) as 1 | 2 | 3 | 4 | 5)}
                className="h-7 rounded border border-[#cbd5e1] bg-white px-3 hover:bg-[#eff6ff] disabled:opacity-40"
              >
                {isEn ? "< Back" : "< 上一步"}
              </button>
            </>
          )}

          {step < 5 ? (
            <>
              <button
                type="button"
                disabled={!canGoNext}
                onClick={() => setStep((s) => Math.min(5, s + 1) as 1 | 2 | 3 | 4 | 5)}
                className="h-7 rounded border border-[#2563eb] bg-[#eff6ff] px-4 font-medium text-[#1d4ed8] hover:bg-[#dbeafe] disabled:border-[#cbd5e1] disabled:bg-white disabled:text-[#94a3b8]"
              >
                {isEn ? "Next >" : "下一步 >"}
              </button>
              <button
                type="button"
                disabled={!canGoNext && step < 2}
                onClick={() => {
                  if (step === 1) {
                    setStep(2);
                  } else if (selectedObjects.length > 0 && selectedObjects.every((o) => Boolean((outputPaths[o.name] || "").trim()))) {
                    setStep(5);
                  }
                }}
                className="h-7 rounded border border-[#cbd5e1] bg-white px-2.5 hover:bg-[#eff6ff] disabled:opacity-40"
              >
                {">>"}
              </button>
            </>
          ) : (
            <button
              type="button"
              disabled={running || selectedObjects.length === 0}
              onClick={() => void handleStartExport()}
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

      {/* Advanced Settings Sub-Dialog */}
      {advancedOpen && (
        <div className="fixed inset-0 z-[60] flex items-center justify-center bg-black/40 p-4">
          <div className="w-full max-w-[340px] rounded-md border border-[#cbd5e1] bg-white shadow-2xl text-xs">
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
              <div>
                <label className="mb-1 block text-[11px]">
                  {isEn ? "Encoding:" : "編碼:"}
                </label>
                <select
                  value={encoding}
                  onChange={(e) => setEncoding(e.target.value)}
                  className="h-7 w-full rounded border border-[#cbd5e1] bg-white px-2 text-[11px]"
                >
                  {ENCODING_OPTIONS.map((opt) => (
                    <option key={opt.value} value={opt.value}>
                      {opt.label}
                    </option>
                  ))}
                </select>
              </div>
              <div className="space-y-1.5">
                <label className="flex cursor-pointer items-center gap-2">
                  <input
                    type="checkbox"
                    checked={addTimestamp}
                    onChange={(e) => setAddTimestamp(e.target.checked)}
                  />
                  <span>{isEn ? "Add timestamp" : "加入時間戳記"}</span>
                </label>
                <select
                  disabled={!addTimestamp}
                  value={timestampPattern}
                  onChange={(e) => setTimestampPattern(e.target.value as TimestampPattern)}
                  className="h-7 w-full rounded border border-[#cbd5e1] bg-white px-2 font-mono text-[11px] disabled:opacity-45"
                >
                  <option value="YYYYMMDD">YYYYMMDD</option>
                  <option value="YYYY-MM-DD">YYYY-MM-DD</option>
                  <option value="YYYYMMDD_HHMMSS">YYYYMMDD_HHMMSS</option>
                  <option value="YYYYMMDDHHmmss">YYYYMMDDHHmmss</option>
                </select>
              </div>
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

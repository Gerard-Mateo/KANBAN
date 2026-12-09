import * as XLSX from "xlsx";
import {
  clampGoal,
  normalizeDayOrder,
  stepsFromText,
  stepsToText,
  normalizeRedefinitions,
  COLUMNS,
  COLUMN_TITLES,
  TYPE_LABELS,
  typeLabel,
  tagsForTask,
  type BoardState,
  type ColumnId,
  type MoveEvent,
  type Redefinition,
  type TagTone,
  type Task,
} from "./kanban-data";
import { colorFromValue, colorHex, colorOf, getCustomTypes } from "./custom-types";
import { getOkrs, krProgress, normalizeOkrs, objectiveProgress, type Objective } from "./okrs";
import { isIsoDay, normalizeDays, toIso } from "./calendar";

type Row = {
  Estado: string;
  Tarea: string;
  Tipo: string;
  Etiquetas: string;
  Creada: string;
  Meta: number | string;
  Avance: number | string;
  /** Días del calendario, "2026-10-08, 2026-10-09". */
  Días: string;
  /** Puesto en cada día, "2026-10-08:0, 2026-10-09:2". */
  "Orden en el día": string;
  /** Pasos en orden, "[x] Crear cuenta | Datos de pago". */
  Pasos: string;
  Descripción: string;
};

type MoveRow = {
  Tarea: string;
  Desde: string;
  Hacia: string;
  Fecha: string;
  Hora: string;
};

export function moveRows(board: BoardState): MoveRow[] {
  const rows: MoveRow[] = [];
  for (const col of COLUMNS) {
    for (const task of board[col.id]) {
      for (const ev of task.history ?? []) {
        const d = new Date(ev.at);
        rows.push({
          Tarea: task.title,
          Desde: ev.from ? COLUMN_TITLES[ev.from] : "Creada",
          Hacia: COLUMN_TITLES[ev.to],
          Fecha: d.toLocaleDateString("es-EC"),
          Hora: d.toLocaleTimeString("es-EC"),
        });
      }
    }
  }
  return rows.sort((a, b) => (a.Fecha + a.Hora).localeCompare(b.Fecha + b.Hora));
}

export function boardRows(board: BoardState): Row[] {
  const rows: Row[] = [];
  for (const col of COLUMNS) {
    for (const task of board[col.id]) {
      rows.push({
        Estado: col.title,
        Tarea: task.title,
        Tipo: task.type ? typeLabel(task.type) : "—",
        Etiquetas: tagsForTask(task)
          .map((t) => t.label)
          .join(", "),
        Creada: task.createdAt ? new Date(task.createdAt).toLocaleString("es-EC") : "",
        Meta: task.goal?.target ?? "",
        Avance: task.goal ? task.goal.current : "",
        Días: (task.days ?? []).join(", "),
        "Orden en el día": Object.entries(task.dayOrder ?? {})
          .map(([d, n]) => `${d}:${n}`)
          .join(", "),
        Pasos: stepsToText(task.steps ?? []),
        Descripción: task.description ?? "",
      });
    }
  }
  return rows;
}

function download(blob: Blob, filename: string) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
}

// Fecha y hora locales en el nombre del archivo (no solo la fecha), para que
// exportar varias veces el mismo día no vaya sobrescribiendo el anterior.
export const stamp = () => {
  const d = new Date();
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}_${pad(d.getHours())}-${pad(d.getMinutes())}-${pad(d.getSeconds())}`;
};

export const xlsxFileName = () => `tareas-${stamp()}.xlsx`;

export function exportCsv(board: BoardState) {
  const rows = boardRows(board);
  const sheet = XLSX.utils.json_to_sheet(rows);
  const csv = XLSX.utils.sheet_to_csv(sheet);
  download(
    new Blob(["\uFEFF" + csv], { type: "text/csv;charset=utf-8;" }),
    `tareas-${stamp()}.csv`,
  );
}

export function exportHistoryCsv(board: BoardState) {
  const rows = moveRows(board);
  const sheet = XLSX.utils.json_to_sheet(
    rows.length ? rows : [{ Tarea: "", Desde: "", Hacia: "", Fecha: "", Hora: "" }],
  );
  const csv = XLSX.utils.sheet_to_csv(sheet);
  download(
    new Blob(["\uFEFF" + csv], { type: "text/csv;charset=utf-8;" }),
    `movimientos-${stamp()}.csv`,
  );
}

const XLSX_MIME = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";

/** Arma el libro de Excel (hojas "Tareas" + "Movimientos") como bytes crudos,
 * sin disparar ninguna descarga -- lo reutilizan tanto exportXlsx (descarga
 * del navegador) como el guardado directo a una carpeta local. */
export function buildXlsxBuffer(board: BoardState): ArrayBuffer {
  const rows = boardRows(board);
  const sheet = XLSX.utils.json_to_sheet(rows);
  sheet["!cols"] = [
    { wch: 14 },
    { wch: 70 },
    { wch: 12 },
    { wch: 24 },
    { wch: 20 },
    { wch: 6 },
    { wch: 7 },
    { wch: 36 },
    { wch: 30 },
  ];
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, sheet, "Tareas");

  const moves = moveRows(board);
  const moveSheet = XLSX.utils.json_to_sheet(
    moves.length ? moves : [{ Tarea: "", Desde: "", Hacia: "", Fecha: "", Hora: "" }],
  );
  moveSheet["!cols"] = [{ wch: 70 }, { wch: 16 }, { wch: 16 }, { wch: 14 }, { wch: 14 }];
  XLSX.utils.book_append_sheet(wb, moveSheet, "Movimientos");

  // Definiciones anteriores de las tareas redefinidas, ligadas por el título actual.
  const redefRows = redefinitionRows(board);
  if (redefRows.length) {
    const redefSheet = XLSX.utils.json_to_sheet(redefRows);
    redefSheet["!cols"] = [
      { wch: 60 },
      { wch: 60 },
      { wch: 14 },
      { wch: 12 },
      { wch: 12 },
      { wch: 30 },
    ];
    XLSX.utils.book_append_sheet(wb, redefSheet, REDEF_SHEET);
  }

  // Tipos personalizados con su color, para recuperarlos al importar.
  const customTypes = getCustomTypes();
  if (customTypes.length) {
    const typeSheet = XLSX.utils.json_to_sheet(
      customTypes.map((c) => ({ Tipo: c.label, Color: colorHex(colorOf(c.label, customTypes)) })),
    );
    typeSheet["!cols"] = [{ wch: 26 }, { wch: 14 }];
    XLSX.utils.book_append_sheet(wb, typeSheet, "Tipos");
  }

  appendOkrSheets(wb, getOkrs());

  return XLSX.write(wb, { bookType: "xlsx", type: "array" }) as ArrayBuffer;
}

export function exportXlsx(board: BoardState) {
  const out = buildXlsxBuffer(board);
  download(new Blob([out], { type: XLSX_MIME }), xlsxFileName());
}

/* ------------------------------- Importación ------------------------------ */

const norm = (v: unknown) =>
  String(v ?? "")
    .trim()
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "");

function columnFromLabel(value: unknown): ColumnId | null {
  const n = norm(value);
  for (const c of COLUMNS) if (norm(c.title) === n || c.id === n) return c.id;
  if (n.includes("progreso") || n.includes("doing")) return "doing";
  if (n.includes("hecho") || n.includes("done")) return "done";
  if (n.includes("hacer") || n.includes("todo") || n.includes("pendiente")) return "todo";
  return null;
}

function typeFromLabel(value: unknown): TagTone | undefined {
  const n = norm(value);
  if (!n || n === "—" || n === "-") return undefined;
  for (const [tone, label] of Object.entries(TYPE_LABELS))
    if (norm(label) === n) return tone as TagTone;
  // Etiqueta desconocida = tipo personalizado (así un export se puede volver a importar).
  return String(value).trim();
}

/** Fechas exportadas con toLocaleString("es-EC"): d/m/yyyy, h:mm:ss a. m. */
function parseLocalDate(value: unknown): number | undefined {
  if (value == null || value === "") return undefined;
  if (value instanceof Date) return value.getTime();
  if (typeof value === "number") {
    const parsed = XLSX.SSF.parse_date_code(value);
    if (!parsed) return undefined;
    return new Date(parsed.y, parsed.m - 1, parsed.d, parsed.H, parsed.M, parsed.S).getTime();
  }
  const str = String(value).trim();
  const m = str.match(
    /^(\d{1,2})\/(\d{1,2})\/(\d{4})(?:,?\s+(\d{1,2}):(\d{2})(?::(\d{2}))?\s*(a\.?\s?m\.?|p\.?\s?m\.?|AM|PM)?)?/i,
  );
  if (m) {
    let hour = Number(m[4] ?? 0);
    const suffix = norm(m[7]).replace(/[.\s]/g, "");
    if (suffix === "pm" && hour < 12) hour += 12;
    if (suffix === "am" && hour === 12) hour = 0;
    return new Date(
      Number(m[3]),
      Number(m[2]) - 1,
      Number(m[1]),
      hour,
      Number(m[5] ?? 0),
      Number(m[6] ?? 0),
    ).getTime();
  }
  const t = Date.parse(str);
  return Number.isNaN(t) ? undefined : t;
}

/* --------------------------------- OKRs ---------------------------------- */
// Tres hojas planas enlazadas por referencias legibles: O1 es el objetivo 1 y
// O1.KR2 su segundo resultado clave. Así el Excel se puede leer a mano y, al
// importarlo, cada KR y cada tarea vuelve a su sitio.

const OBJ_SHEET = "Objetivos";
const KR_SHEET = "Resultados clave";
const KR_TASK_SHEET = "Tareas KR";

function appendOkrSheets(wb: XLSX.WorkBook, okrs: Objective[]) {
  if (okrs.length === 0) return;
  const objRows = okrs.map((o, oi) => ({
    Ref: `O${oi + 1}`,
    Objetivo: o.title,
    Descripción: o.description,
    Periodo: o.period,
    Estado: o.status,
    "Avance %": objectiveProgress(o),
  }));
  const krRows = okrs.flatMap((o, oi) =>
    o.keyResults.map((kr, ki) => ({
      Ref: `O${oi + 1}.KR${ki + 1}`,
      "Ref objetivo": `O${oi + 1}`,
      "Resultado clave": kr.title,
      Específico: kr.specific,
      Medible: kr.measurable,
      Alcanzable: kr.achievable,
      Relevante: kr.relevant,
      Unidad: kr.unit,
      Inicio: kr.startValue,
      Actual: kr.currentValue,
      Meta: kr.targetValue,
      Dirección: kr.direction === "down" ? "Bajar" : "Subir",
      "Fecha límite": kr.dueDate ?? "",
      Creado: new Date(kr.createdAt).toLocaleString("es-EC"),
      "Avance %": krProgress(kr),
    })),
  );
  const taskRows = okrs.flatMap((o, oi) =>
    o.keyResults.flatMap((kr, ki) =>
      kr.tasks.map((t) => ({
        "Ref KR": `O${oi + 1}.KR${ki + 1}`,
        Tarea: t.title,
        "Tarea del tablero": t.boardTaskTitle,
        Hecha: t.done ? "Sí" : "No",
        Peso: t.weight,
        Tipo: t.type ? typeLabel(t.type) : "",
      })),
    ),
  );

  const objSheet = XLSX.utils.json_to_sheet(objRows);
  objSheet["!cols"] = [{ wch: 6 }, { wch: 48 }, { wch: 48 }, { wch: 12 }, { wch: 10 }, { wch: 9 }];
  XLSX.utils.book_append_sheet(wb, objSheet, OBJ_SHEET);

  const krSheet = XLSX.utils.json_to_sheet(
    krRows.length ? krRows : [{ Ref: "", "Ref objetivo": "", "Resultado clave": "" }],
  );
  krSheet["!cols"] = [
    { wch: 9 },
    { wch: 12 },
    { wch: 44 },
    ...Array.from({ length: 4 }, () => ({ wch: 30 })),
    { wch: 10 },
    { wch: 8 },
    { wch: 8 },
    { wch: 8 },
    { wch: 9 },
    { wch: 13 },
    { wch: 20 },
    { wch: 9 },
  ];
  XLSX.utils.book_append_sheet(wb, krSheet, KR_SHEET);

  const taskSheet = XLSX.utils.json_to_sheet(
    taskRows.length ? taskRows : [{ "Ref KR": "", Tarea: "", "Tarea del tablero": "", Hecha: "" }],
  );
  taskSheet["!cols"] = [{ wch: 9 }, { wch: 48 }, { wch: 48 }, { wch: 7 }, { wch: 6 }, { wch: 14 }];
  XLSX.utils.book_append_sheet(wb, taskSheet, KR_TASK_SHEET);
}

/** "2026-10-01" tal cual, o una fecha que Excel haya convertido por su cuenta. */
function isoDay(value: unknown): string | null {
  if (value instanceof Date) {
    const p = (n: number) => String(n).padStart(2, "0");
    return `${value.getFullYear()}-${p(value.getMonth() + 1)}-${p(value.getDate())}`;
  }
  const s = String(value ?? "").trim();
  if (/^\d{4}-\d{2}-\d{2}$/.test(s)) return s;
  const t = parseLocalDate(s);
  return t === undefined ? null : isoDay(new Date(t));
}

const strictDate = (v: unknown) =>
  v instanceof Date ||
  typeof v === "number" ||
  /^(\d{4}-\d{2}-\d{2}|\d{1,2}\/\d{1,2}\/\d{4})$/.test(String(v ?? "").trim());

const rows = (wb: XLSX.WorkBook, name: string) => {
  const sheet = wb.SheetNames.find((n) => norm(n) === norm(name));
  return sheet
    ? XLSX.utils.sheet_to_json<Record<string, unknown>>(wb.Sheets[sheet]!, { defval: "" })
    : null;
};

/** null si el archivo no trae OKRs (así importar un Excel viejo no borra los tuyos). */
function parseOkrSheets(wb: XLSX.WorkBook): Objective[] | null {
  const objRows = rows(wb, OBJ_SHEET);
  if (!objRows) return null;
  const text = (v: unknown) => String(v ?? "").trim();
  const numOr = (v: unknown, d: number) => {
    const n = Number(v);
    return v === "" || !Number.isFinite(n) ? d : n;
  };
  // Sin columna (o vacía) se deduce del inicio y la meta al normalizar.
  const direction = (v: unknown) => {
    const d = norm(v);
    if (["bajar", "down", "menos", "menos es mejor"].includes(d)) return "down";
    if (["subir", "up", "mas", "mas es mejor"].includes(d)) return "up";
    return undefined;
  };

  const byRef = new Map<string, Record<string, unknown>>();
  const byTitle = new Map<string, Record<string, unknown>>();
  const objectives: Record<string, unknown>[] = [];
  for (const r of objRows) {
    const title = text(r["Objetivo"]);
    if (!title) continue;
    const obj: Record<string, unknown> = {
      title,
      description: text(r["Descripción"]),
      period: text(r["Periodo"]),
      status: text(r["Estado"]) || "active",
      keyResults: [] as Record<string, unknown>[],
    };
    objectives.push(obj);
    if (text(r["Ref"])) byRef.set(norm(text(r["Ref"])), obj);
    byTitle.set(norm(title), obj);
  }

  const krByRef = new Map<string, Record<string, unknown>>();
  for (const r of rows(wb, KR_SHEET) ?? []) {
    const title = text(r["Resultado clave"]);
    const parent =
      byRef.get(norm(text(r["Ref objetivo"]))) ?? byTitle.get(norm(text(r["Objetivo"])));
    if (!title || !parent) continue;
    const kr: Record<string, unknown> = {
      title,
      specific: text(r["Específico"]),
      measurable: text(r["Medible"]),
      achievable: text(r["Alcanzable"]),
      relevant: text(r["Relevante"]),
      unit: text(r["Unidad"]),
      startValue: numOr(r["Inicio"], 0),
      currentValue: numOr(r["Actual"], 0),
      targetValue: numOr(r["Meta"], 100),
      direction: direction(r["Dirección"]),
      // Los Excel viejos traían una columna "Con plazo" de texto libre: solo
      // vale si es una fecha de verdad, no "fin de año".
      dueDate:
        isoDay(r["Fecha límite"]) ?? (strictDate(r["Con plazo"]) ? isoDay(r["Con plazo"]) : null),
      createdAt: parseLocalDate(r["Creado"]) ?? Date.now(),
      tasks: [] as Record<string, unknown>[],
    };
    (parent["keyResults"] as Record<string, unknown>[]).push(kr);
    if (text(r["Ref"])) krByRef.set(norm(text(r["Ref"])), kr);
  }

  for (const r of rows(wb, KR_TASK_SHEET) ?? []) {
    const title = text(r["Tarea"]);
    const kr = krByRef.get(norm(text(r["Ref KR"])));
    if (!title || !kr) continue;
    (kr["tasks"] as Record<string, unknown>[]).push({
      title,
      boardTaskTitle: text(r["Tarea del tablero"]) || title,
      done: ["si", "sí", "true", "1", "x", "yes"].includes(norm(text(r["Hecha"]))),
      // Los Excel de antes no traen peso ni tipo: peso 1 y sin tipo.
      weight: numOr(r["Peso"], 1),
      type: typeFromLabel(r["Tipo"]) ?? null,
    });
  }

  return normalizeOkrs(objectives);
}

export type ImportedType = { label: string; hue: number; chroma: number };
export type ImportResult = {
  board: BoardState;
  taskCount: number;
  moveCount: number;
  types: ImportedType[];
  /** null = el archivo no trae OKRs y se conservan los actuales. */
  okrs: Objective[] | null;
};

const REDEF_SHEET = "Redefiniciones";

function redefinitionRows(board: BoardState) {
  return COLUMNS.flatMap((col) =>
    board[col.id].flatMap((task) =>
      (task.redefinitions ?? []).map((r) => {
        const d = new Date(r.at);
        return {
          Tarea: task.title,
          "Definición anterior": r.title,
          "Tipo anterior": r.type ? typeLabel(r.type) : "",
          Fecha: d.toLocaleDateString("es-EC"),
          Hora: d.toLocaleTimeString("es-EC"),
          Motivo: r.reason ?? "",
        };
      }),
    ),
  );
}

function redefinitionsByTitle(rows: Record<string, unknown>[]): Map<string, Redefinition[]> {
  const raw = new Map<string, unknown[]>();
  for (const row of rows) {
    const title = String(row["Tarea"] ?? "").trim();
    if (!title) continue;
    const at = parseLocalDate(
      `${String(row["Fecha"] ?? "").trim()} ${String(row["Hora"] ?? "").trim()}`,
    );
    const list = raw.get(title) ?? [];
    list.push({
      title: String(row["Definición anterior"] ?? ""),
      type: typeFromLabel(row["Tipo anterior"]) ?? "",
      at: at ?? 0,
      reason: String(row["Motivo"] ?? ""),
    });
    raw.set(title, list);
  }
  return new Map([...raw].map(([title, list]) => [title, normalizeRedefinitions(list)]));
}

function historyByTitle(rows: Record<string, unknown>[]): Map<string, MoveEvent[]> {
  const map = new Map<string, MoveEvent[]>();
  for (const row of rows) {
    const title = String(row["Tarea"] ?? "").trim();
    const to = columnFromLabel(row["Hacia"]);
    if (!title || !to) continue;
    const fromRaw = row["Desde"];
    const from = norm(fromRaw) === "creada" ? null : columnFromLabel(fromRaw);
    const at =
      parseLocalDate(`${String(row["Fecha"] ?? "").trim()} ${String(row["Hora"] ?? "").trim()}`) ??
      Date.now();
    const list = map.get(title) ?? [];
    list.push({ at, from, to });
    map.set(title, list);
  }
  for (const list of map.values()) list.sort((a, b) => a.at - b.at);
  return map;
}

/** "2026-10-08, 2026-10-09" (o una sola fecha que Excel convirtió por su cuenta). */
function parseDays(value: unknown): string[] {
  if (value instanceof Date) return [toIso(value)];
  return normalizeDays(
    String(value ?? "")
      .split(/[\s,;]+/)
      .filter(isIsoDay),
  );
}

export async function parseBoardFile(file: File): Promise<ImportResult> {
  const buffer = await file.arrayBuffer();
  const wb = XLSX.read(buffer, { type: "array", cellDates: true });

  const taskSheetName = wb.SheetNames.find((n) => norm(n) === "tareas") ?? wb.SheetNames[0];
  if (!taskSheetName) throw new Error("El archivo no tiene hojas de datos.");
  const taskRows = XLSX.utils.sheet_to_json<Record<string, unknown>>(wb.Sheets[taskSheetName]!, {
    defval: "",
  });

  const moveSheetName = wb.SheetNames.find((n) => norm(n) === "movimientos");
  const moveRowsRaw = moveSheetName
    ? XLSX.utils.sheet_to_json<Record<string, unknown>>(wb.Sheets[moveSheetName]!, { defval: "" })
    : [];
  const histories = historyByTitle(moveRowsRaw);

  const redefSheetName = wb.SheetNames.find((n) => norm(n) === norm(REDEF_SHEET));
  const redefinitions = redefinitionsByTitle(
    redefSheetName
      ? XLSX.utils.sheet_to_json<Record<string, unknown>>(wb.Sheets[redefSheetName]!, {
          defval: "",
        })
      : [],
  );

  const typesSheetName = wb.SheetNames.find((n) => norm(n) === "tipos");
  const types: ImportedType[] = [];
  if (typesSheetName) {
    const rows = XLSX.utils.sheet_to_json<Record<string, unknown>>(wb.Sheets[typesSheetName]!, {
      defval: "",
    });
    for (const row of rows) {
      const label = String(row["Tipo"] ?? "").trim();
      const color = colorFromValue(row["Color"]);
      if (label && color) types.push({ label, ...color });
    }
  }

  const board: BoardState = { todo: [], doing: [], done: [] };
  let taskCount = 0;
  let moveCount = 0;

  taskRows.forEach((row, i) => {
    const title = String(row["Tarea"] ?? "").trim();
    if (!title) return;
    const col = columnFromLabel(row["Estado"]);
    if (!col) return;
    const createdAt = parseLocalDate(row["Creada"]);
    const history = histories.get(title);
    const target = Number(row["Meta"]);
    const days = parseDays(row["Días"]);
    const dayOrder = normalizeDayOrder(
      Object.fromEntries(
        [...String(row["Orden en el día"] ?? "").matchAll(/(\d{4}-\d{2}-\d{2})\s*:\s*(\d+)/g)].map(
          (m) => [m[1]!, Number(m[2])],
        ),
      ),
    );
    const steps = stepsFromText(row["Pasos"]);
    const description = String(row["Descripción"] ?? "").trim();
    const task: Task = {
      id: `${col[0]}${Date.now()}-${i}-${Math.random().toString(36).slice(2, 6)}`,
      title,
      ...(description ? { description } : {}),
      ...(createdAt !== undefined ? { createdAt } : {}),
      ...(typeFromLabel(row["Tipo"]) ? { type: typeFromLabel(row["Tipo"])! } : {}),
      ...(history?.length ? { history: [...history] } : {}),
      ...(target >= 1 ? { goal: clampGoal({ target, current: Number(row["Avance"]) }) } : {}),
      ...(days.length ? { days } : {}),
      ...(Object.keys(dayOrder).length ? { dayOrder } : {}),
      ...(redefinitions.get(title)?.length ? { redefinitions: redefinitions.get(title)! } : {}),
      ...(steps.length ? { steps } : {}),
    };
    moveCount += history?.length ?? 0;
    board[col].push(task);
    taskCount += 1;
  });

  if (taskCount === 0)
    throw new Error(
      'No se encontraron tareas válidas. El archivo debe tener columnas "Estado" y "Tarea".',
    );

  return { board, taskCount, moveCount, types, okrs: parseOkrSheets(wb) };
}

// Вложения к отчётам (чеки, акты, сканы документов, таблицы, архивы).
// ХРАНЕНИЕ — НА СЕРВЕРЕ: метаданные каждого файла живут в таблице MySQL
// report_attachments, содержимое — в файле на диске
// (server-php/data/attachments/<report_id>/<uuid>, см. server-php/routes/attachments.php).
// В localStorage / записи отчётов base64-содержимое НЕ сохраняется — клиент
// хранит только метаданные (ReportAttachment без поля data), а содержимое
// подгружается по запросу через API (просмотр превью, открытие, скачивание).
//
// Ограничения (проверяются и на клиенте, и на сервере):
//  • размер готового вложения — не более MAX_ATTACHMENT_BYTES (1 МБ);
//  • разрешены только распространённые форматы изображений, документов,
//    таблиц и архивов (см. ACCEPT_EXTENSIONS / isAllowedFile);
//  • «большие» изображения сжимаются на лету при загрузке: перекодирование
//    в JPEG со снижением качества и уменьшением разрешения до fit'а в лимит.

import { api, TOKEN_KEY } from './api';
import type { ServerAttachmentDto } from './api';

export interface ReportAttachment {
  id: string;
  name: string;      // исходное имя файла
  mime: string;      // MIME-тип сохранённого файла (после возможного сжатия)
  size: number;      // размер сохранённых данных на сервере (байт)
  added_at: string;  // ISO-дата добавления
}

// Метаданные вложения, ещё не отправленного на сервер (локальная подготовка в форме)
interface PendingAttachment extends ReportAttachment {
  dataBase64: string; // содержимое файла (base64) — уходит на сервер при сохранении отчёта
}

export function isPendingAttachment(a: ReportAttachment): a is PendingAttachment {
  return typeof (a as PendingAttachment).dataBase64 === 'string';
}

// ─── Серверные URL содержимого вложений ──────────────────────────────────────

export function attachmentDownloadUrl(reportId: string | number, attId: string): string {
  const raw = (window as any)?.SVDRIVERS_API_BASE;
  const base = typeof raw === 'string' && raw.trim() ? raw.trim().replace(/\/+$/, '') : '/api';
  return `${base}/reports/${reportId}/attachments/${attId}/download`;
}

// Содержимое файла с сервера в виде blob-URL (для <img>/<iframe>/новой вкладки).
// Запрос с Authorization, поэтому сначала fetch → Blob, затем object URL.
const blobCache = new Map<string, Promise<string>>();

export function attachmentBlobUrl(reportId: string | number, att: ReportAttachment): Promise<string> {
  if (isPendingAttachment(att)) {
    // Файл ещё не загружен на сервер (форма с несохранённым новым отчётом) — из памяти
    return Promise.resolve(att.dataBase64);
  }
  const key = `${reportId}:${att.id}`;
  let p = blobCache.get(key);
  if (!p) {
    p = (async () => {
      const res = await fetch(attachmentDownloadUrl(reportId, att.id), {
        headers: localStorage.getItem(TOKEN_KEY)
          ? { Authorization: `Bearer ${localStorage.getItem(TOKEN_KEY)}` }
          : {},
      });
      if (!res.ok) throw new Error(`Не удалось загрузить вложение (${res.status})`);
      return URL.createObjectURL(await res.blob());
    })();
    blobCache.set(key, p);
    p.catch(() => blobCache.delete(key)); // повторная попытка после ошибки
  }
  return p;
}

export async function openAttachment(reportId: string | number, att: ReportAttachment): Promise<void> {
  const url = await attachmentBlobUrl(reportId, att);
  window.open(url, '_blank');
}

export async function downloadAttachment(reportId: string | number, att: ReportAttachment): Promise<void> {
  const url = await attachmentBlobUrl(reportId, att);
  const a = document.createElement('a');
  a.href = url;
  a.download = att.name;
  document.body.appendChild(a);
  a.click();
  a.remove();
}

export const MAX_ATTACHMENT_BYTES = 1024 * 1024; // 1 МБ

// Максимум вложений в одном отчёте — защита от разрастания записи
export const MAX_ATTACHMENTS_PER_REPORT = 10;

// Распространённые форматы: изображения / документы / таблицы / архивы
const ACCEPT_EXTENSIONS = [
  '.jpg', '.jpeg', '.png', '.gif', '.webp', '.bmp', '.heic', '.heif', '.svg', '.tif', '.tiff',
  '.pdf', '.doc', '.docx', '.txt', '.rtf', '.odt',
  '.xls', '.xlsx', '.csv', '.ods',
  '.zip', '.rar', '.7z', '.gz',
];

export const ACCEPT_ATTR = ACCEPT_EXTENSIONS.join(',');

export function formatFileSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} Б`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(0)} КБ`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} МБ`;
}

export function isImageMime(mime: string): boolean {
  return mime.startsWith('image/');
}

export function isAllowedFile(file: File): boolean {
  const lower = file.name.toLowerCase();
  return ACCEPT_EXTENSIONS.some(ext => lower.endsWith(ext));
}

function readAsDataURL(file: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(new Error('Не удалось прочитать файл'));
    reader.readAsDataURL(file);
  });
}

function loadImage(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error('Не удалось открыть изображение'));
    img.src = src;
  });
}

// Эвристика: достаточно ли маленькое качество JPEG, чтобы уложиться в лимит
// при данном масштабе сторон.
function fitsAtScale(img: HTMLImageElement, scale: number, quality: number): boolean {
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round(img.naturalWidth * scale));
  canvas.height = Math.max(1, Math.round(img.naturalHeight * scale));
  const ctx = canvas.getContext('2d');
  if (!ctx) return false;
  ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
  const url = canvas.toDataURL('image/jpeg', quality);
  // длина base64 ≈ 3/4 от размера байтов
  return Math.floor((url.length - url.indexOf(',') - 1) * 0.75) <= MAX_ATTACHMENT_BYTES;
}

// Сжатие «на лету»: уменьшаем разрешение (×0.85 за шаг, минимум 600 px по
// длинной стороне) и перекодируем в JPEG (качество 0.8 → 0.4), подбирая
// параметры так, чтобы результат гарантированно поместился в лимит 1 МБ.
async function compressImageToLimit(file: File): Promise<{ dataUrl: string; mime: string; size: number }> {
  const dataUrl = await readAsDataURL(file);
  const img = await loadImage(dataUrl);
  let scale = 1;
  let quality = 0.8;
  const minSide = Math.max(img.naturalWidth, img.naturalHeight);
  for (;;) {
    if (fitsAtScale(img, scale, quality)) break;
    const next = scale * 0.85;
    if (Math.round(minSide * next) >= 600) {
      scale = next;
    } else if (quality > 0.4) {
      quality = Math.max(0.4, quality - 0.1);
    } else {
      throw new Error(`Не удалось сжать изображение «${file.name}» до ${formatFileSize(MAX_ATTACHMENT_BYTES)}`);
    }
  }
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round(img.naturalWidth * scale));
  canvas.height = Math.max(1, Math.round(img.naturalHeight * scale));
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('Браузер не поддерживает сжатие изображений (canvas)');
  ctx.fillStyle = '#ffffff'; // JPEG без альфа-канала — фон под прозрачные PNG
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
  const out = canvas.toDataURL('image/jpeg', quality);
  const size = Math.floor((out.length - out.indexOf(',') - 1) * 0.75);
  return { dataUrl: out, mime: 'image/jpeg', size };
}

// Главный вход для UI: проверяет формат/размер, при необходимости сжимает
// изображение и возвращает подготовленное вложение (содержимое во временном
// поле dataBase64 — будет отправлено на сервер при сохранении отчёта).
// Бросает Error с русским сообщением, которое можно показать пользователю.
export async function prepareAttachment(file: File): Promise<PendingAttachment> {
  if (!isAllowedFile(file)) {
    throw new Error(
      `Файл «${file.name}» недопустимого формата. Разрешены: изображения (jpg, png, gif, webp…), ` +
      'документы (pdf, doc(x), txt, rtf, odt), таблицы (xls(x), csv, ods), архивы (zip, rar, 7z, gz)'
    );
  }

  let data: string;
  let mime: string;
  let size: number;
  let name = file.name;

  if (isImageMime(file.type || '') && file.size > MAX_ATTACHMENT_BYTES) {
    // Большое изображение — сжимаем на лету в JPEG
    const c = await compressImageToLimit(file);
    data = c.dataUrl;
    mime = c.mime;
    size = c.size;
    if (!/\.(jpe?g)$/i.test(name)) name = name.replace(/\.[^.]+$/, '') + '.jpg';
  } else {
    if (file.size > MAX_ATTACHMENT_BYTES) {
      throw new Error(
        `Файл «${file.name}» слишком большой: ${formatFileSize(file.size)} (максимум ${formatFileSize(MAX_ATTACHMENT_BYTES)})`
      );
    }
    data = await readAsDataURL(file);
    mime = file.type || 'application/octet-stream';
    size = file.size;
  }

  return {
    id: generateLocalId(),
    name,
    mime,
    size,
    dataBase64: data,   // будет отправлен на сервер при сохранении отчёта
    added_at: new Date().toISOString(),
  };
}

// Локальный id для ещё не загруженных на сервер вложений (сервер назначит свой UUID)
function generateLocalId(): string {
  return typeof crypto !== 'undefined' && 'randomUUID' in crypto
    ? crypto.randomUUID()
    : `local-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
}

// ─── Синхронизация списка вложений отчёта с сервером ─────────────────────────
// diff между тем, что есть на сервере (метаданные), и тем, что в UI:
//  • новые (с dataBase64) — загружаются POST'ом;
//  • удалённые — DELETE'ятся.
// Возвращает актуальный список метаданных (id — серверные UUID).

export function toServerMeta(list: ReportAttachment[]): ReportAttachment[] {
  return list.map(({ name, mime, size, added_at, ...rest }: any) => ({
    id: rest.id, name, mime, size, added_at,
  }));
}

export async function syncAttachmentsWithServer(
  reportId: string | number,
  previous: ReportAttachment[],   // вложения, которые были на сервере до правки
  next: ReportAttachment[],       // текущий список в UI (может содержать pending)
): Promise<ReportAttachment[]> {
  const prevIds = new Set(previous.map(a => a.id));
  const result: ReportAttachment[] = [];

  for (const att of next) {
    if (isPendingAttachment(att)) {
      const uploaded = await api.uploadAttachment(reportId, {
        name: att.name,
        mime: att.mime,
        dataBase64: att.dataBase64.split(',').pop() || att.dataBase64,
      });
      result.push(dtoToMeta(uploaded.attachment));
    } else {
      result.push(att);
    }
  }

  const keptIds = new Set(next.map(a => a.id));
  for (const old of previous) {
    if (!keptIds.has(old.id) && prevIds.has(old.id)) {
      try { await api.deleteAttachment(reportId, old.id); } catch { /* уже удалено */ }
    }
  }

  return result;
}

export function dtoToMeta(d: ServerAttachmentDto): ReportAttachment {
  return { id: d.id, name: d.name, mime: d.mime, size: d.size, added_at: d.added_at };
}

// Метаданные всех вложений отчёта с сервера
export async function fetchReportAttachments(reportId: string | number): Promise<ReportAttachment[]> {
  const { attachments } = await api.listAttachments(reportId);
  return attachments.map(dtoToMeta);
}

// Вложения к отчётам (чеки, акты, сканы документов, таблицы, архивы).
// Хранятся прямо в записи отчёта: файл читается как data URL и сохраняется
// вместе с остальными полями WeeklyReport (localStorage / бэкенд).
//
// Ограничения:
//  • размер готового вложения — не более MAX_ATTACHMENT_BYTES (1 МБ);
//  • разрешены только распространённые форматы изображений, документов,
//    таблиц и архивов (см. ACCEPT_EXTENSIONS / isAllowedFile);
//  • «большие» изображения сжимаются на лету при загрузке: перекодирование
//    в JPEG со снижением качества и уменьшением разрешения до fit'а в лимит.

import { generateId } from './calculations';

export interface ReportAttachment {
  id: string;
  name: string;      // исходное имя файла
  mime: string;      // MIME-тип сохранённого файла (после возможного сжатия)
  size: number;      // размер сохранённых данных (байт)
  data: string;      // data URL со всем содержимым файла
  added_at: string;  // ISO-дата добавления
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
// изображение и возвращает готовое вложение. Бросает Error с русским
// сообщением, которое можно показать пользователю.
export async function prepareAttachment(file: File): Promise<ReportAttachment> {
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
    id: generateId(),
    name,
    mime,
    size,
    data,
    added_at: new Date().toISOString(),
  };
}

export function downloadAttachment(att: ReportAttachment) {
  const a = document.createElement('a');
  a.href = att.data;
  a.download = att.name;
  document.body.appendChild(a);
  a.click();
  a.remove();
}

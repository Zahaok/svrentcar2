import React, { useState, useEffect } from 'react';
import { AlertCircle, Paperclip, Image as ImageIcon, FileText, X } from 'lucide-react';
import {
  ReportAttachment,
  prepareAttachment,
  downloadAttachment,
  openAttachment,
  attachmentBlobUrl,
  formatFileSize,
  isImageMime,
  ACCEPT_ATTR,
  MAX_ATTACHMENT_BYTES,
  MAX_ATTACHMENTS_PER_REPORT,
} from '../../utils/attachments';

export function AttachmentPreview({ reportId, att }: { reportId?: string | number; att: ReportAttachment }) {
  const [url, setUrl] = useState<string>('');
  useEffect(() => {
    let alive = true;
    if (reportId === undefined || reportId === null || reportId === '') { setUrl(''); return; }
    attachmentBlobUrl(reportId, att).then(u => { if (alive) setUrl(u); }).catch(() => { /* превью недоступно */ });
    return () => { alive = false; };
  }, [reportId, att.id]);
  if (!url) {
    return <span className="w-9 h-9 flex items-center justify-center bg-gray-100 rounded border border-gray-200 shrink-0 animate-pulse" />;
  }
  return (
    <img src={url} alt={att.name} title={att.name}
      className="w-9 h-9 object-cover rounded border border-gray-200 shrink-0 cursor-zoom-in"
      onClick={() => reportId !== undefined && openAttachment(reportId, att)} />
  );
}

export function AttachmentChip({ att, reportId, onRemove }: { att: ReportAttachment; reportId?: string | number; onRemove?: () => void }) {
  const isImage = isImageMime(att.mime);
  return (
    <div className="flex items-center gap-2 bg-white border border-gray-200 rounded-lg px-2 py-1.5 text-xs max-w-full">
      {isImage ? (
        <AttachmentPreview att={att} reportId={reportId} />
      ) : (
        <span className="w-9 h-9 flex items-center justify-center bg-gray-100 rounded border border-gray-200 shrink-0">
          <FileText className="w-4 h-4 text-gray-500" />
        </span>
      )}
      <span className="min-w-0">
        <button type="button" onClick={() => reportId !== undefined && downloadAttachment(reportId, att)} title="Скачать файл"
          className="block truncate text-left text-gray-800 hover:text-amber-600 font-medium max-w-[160px]">
          {att.name}
        </button>
        <span className="text-gray-400">{formatFileSize(att.size)}</span>
      </span>
      {onRemove && (
        <button type="button" onClick={onRemove} title="Удалить вложение"
          className="p-1 text-gray-400 hover:text-red-600 rounded shrink-0">
          <X className="w-3.5 h-3.5" />
        </button>
      )}
    </div>
  );
}

interface AttachmentsEditorProps {
  attachments: ReportAttachment[];
  reportId?: string | number;
  onChange: (next: ReportAttachment[]) => void;
}

export function AttachmentsEditor({ attachments, reportId, onChange }: AttachmentsEditorProps) {
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');

  const handleFiles = async (files: FileList | null) => {
    if (!files || files.length === 0) return;
    setErr('');
    setBusy(true);
    try {
      const next = [...attachments];
      for (const file of Array.from(files)) {
        if (next.length >= MAX_ATTACHMENTS_PER_REPORT) {
          setErr(`Максимум ${MAX_ATTACHMENTS_PER_REPORT} вложений на отчёт`);
          break;
        }
        if (next.some(a => a.name === file.name && a.size === file.size)) continue;
        try {
          next.push(await prepareAttachment(file));
        } catch (e: any) {
          setErr(e?.message || 'Не удалось добавить файл');
        }
      }
      onChange(next);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="sm:col-span-2">
      <label className="text-gray-600 text-sm mb-1 flex items-center gap-1.5">
        <Paperclip className="w-3.5 h-3.5 text-gray-400" /> Вложения (чеки, документы, фото)
      </label>
      <div className="border border-dashed border-gray-300 rounded-xl p-3 bg-gray-50 space-y-2">
        {attachments.length > 0 && (
          <div className="flex flex-wrap gap-2">
            {attachments.map(a => (
              <AttachmentChip key={a.id} att={a} reportId={reportId} onRemove={() => onChange(attachments.filter(x => x.id !== a.id))} />
            ))}
          </div>
        )}
        <div className="flex flex-wrap items-center gap-3">
          <label className={`inline-flex items-center gap-2 px-3 py-1.5 rounded-lg text-sm font-medium border transition-all cursor-pointer ${busy ? 'opacity-60 pointer-events-none' : 'bg-white border-gray-300 text-gray-700 hover:border-amber-400 hover:text-amber-600'}`}>
            <ImageIcon className="w-4 h-4" />
            {busy ? 'Обработка…' : 'Прикрепить файлы'}
            <input type="file" multiple accept={ACCEPT_ATTR} className="hidden" disabled={busy}
              onChange={e => { handleFiles(e.target.files); e.target.value = ''; }} />
          </label>
          <span className="text-xs text-gray-400">
            Изображения, документы, таблицы, архивы · до {formatFileSize(MAX_ATTACHMENT_BYTES)} на файл · больших изображений — автосжатие в JPEG
          </span>
        </div>
        {err && (
          <p className="text-red-600 text-xs flex items-center gap-1"><AlertCircle className="w-3.5 h-3.5 shrink-0" /> {err}</p>
        )}
      </div>
    </div>
  );
}

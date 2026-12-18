// Shows a message's photo, voice note, video, document or location.
// Files come from the API (members only); nothing is loaded from WhatsApp directly.
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { FileText, MapPin, Download, ImageOff } from 'lucide-react';
import { mediaUrl } from '../../features/conversations/useConversations.js';
import { fileSize } from './format.js';

function Unavailable({ text }) {
  return (
    <p className="flex items-center gap-1.5 text-sm text-slate-500 italic">
      <ImageOff className="size-4 shrink-0" aria-hidden />
      {text}
    </p>
  );
}

export function MessageMedia({ businessId, message }) {
  const { t, i18n } = useTranslation();
  const [broken, setBroken] = useState(false);
  const { type, media } = message;

  if (type === 'location') {
    const match = /(-?\d+(?:\.\d+)?),\s*(-?\d+(?:\.\d+)?)\s*$/.exec(message.body ?? '');
    if (!match) return null;
    const [, lat, lng] = match;
    return (
      <a
        href={`https://www.openstreetmap.org/?mlat=${lat}&mlon=${lng}#map=17/${lat}/${lng}`}
        target="_blank"
        rel="noopener noreferrer"
        className="inline-flex items-center gap-1.5 text-sm font-medium text-emerald-700 hover:underline"
      >
        <MapPin className="size-4" aria-hidden />
        {t('inbox.openMap')}
      </a>
    );
  }
  if (!media) return null;
  if (media.downloadStatus === 'too_large') return <Unavailable text={t('inbox.media.tooLarge', { size: fileSize(media.size, i18n.language) })} />;
  if (media.downloadStatus !== 'stored') return <Unavailable text={t('inbox.media.notDownloaded')} />;
  if (broken) return <Unavailable text={t('inbox.media.gone')} />;

  const url = mediaUrl(businessId, message);
  const onError = () => setBroken(true);

  if (type === 'image' || type === 'sticker') {
    return (
      <a href={url} target="_blank" rel="noopener noreferrer" className="block">
        <img
          src={url}
          alt={message.body || t(`inbox.types.${type}`)}
          onError={onError}
          loading="lazy"
          className={type === 'sticker' ? 'size-32 object-contain' : 'max-h-72 max-w-full rounded-md object-cover'}
        />
      </a>
    );
  }
  if (type === 'audio') return <audio controls preload="none" src={url} onError={onError} className="w-64 max-w-full" />;
  if (type === 'video') return <video controls preload="metadata" src={url} onError={onError} className="max-h-72 max-w-full rounded-md" />;
  return (
    <a href={url} download={media.filename ?? true} className="flex items-center gap-3 rounded-md border border-slate-200 bg-white/70 px-3 py-2 hover:bg-white">
      <FileText className="size-6 shrink-0 text-slate-500" aria-hidden />
      <span className="min-w-0 flex-1">
        <span className="block truncate text-sm font-medium text-slate-900" dir="auto">{media.filename || t('inbox.types.document')}</span>
        <span className="block text-xs text-slate-500">{[media.mimetype, fileSize(media.size, i18n.language)].filter(Boolean).join(' · ')}</span>
      </span>
      <Download className="size-4 shrink-0 text-slate-500" aria-hidden />
    </a>
  );
}

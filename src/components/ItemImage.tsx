
import React, { useEffect, useRef, useState } from 'react';
import { apiService } from '../api.ts';

/**
 * Authenticated <img>. Fetches /api/items/:id/image with the bearer token,
 * turns the response into a blob URL, and revokes it on unmount or itemId change.
 *
 * Pass `version` (any changing value) when the image is replaced so the
 * component re-fetches instead of showing a stale blob URL.
 */
interface ItemImageProps {
  itemId: string;
  version?: string | number;
  className?: string;
  alt?: string;
  /** Render this element when no image has been uploaded. */
  fallback?: React.ReactNode;
}

const ItemImage: React.FC<ItemImageProps> = ({ itemId, version, className, alt, fallback }) => {
  const [src, setSrc] = useState<string | null>(null);
  const [status, setStatus] = useState<'idle' | 'loading' | 'missing' | 'error'>('idle');
  const lastUrl = useRef<string | null>(null);

  useEffect(() => {
    let alive = true;
    if (lastUrl.current) { URL.revokeObjectURL(lastUrl.current); lastUrl.current = null; }
    setStatus('loading');

    (async () => {
      try {
        const blob = await apiService.fetchItemImage(itemId, version);
        const url = URL.createObjectURL(blob);
        lastUrl.current = url;
        if (alive) {
          setSrc(url);
          setStatus('idle');
        } else {
          URL.revokeObjectURL(url);
        }
      } catch (e: any) {
        if (!alive) return;
        setSrc(null);
        setStatus(e?.status === 404 || e?.status === 410 ? 'missing' : 'error');
        return;
      }
    })();

    return () => {
      alive = false;
      if (lastUrl.current) { URL.revokeObjectURL(lastUrl.current); lastUrl.current = null; }
    };
  }, [itemId, version]);

  if (status === 'loading') {
    return <div className={`bg-slate-100 animate-pulse ${className || ''}`} />;
  }
  if (status === 'missing' || !src) {
    return <>{fallback ?? null}</>;
  }
  return <img src={src} alt={alt || 'Item image'} className={className} loading="lazy" />;
};

export default ItemImage;

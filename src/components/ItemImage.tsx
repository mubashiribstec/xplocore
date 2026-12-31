import React, { useState } from 'react';
import { apiService } from '../api.ts';

/**
 * The picture of an asset. The browser fetches it once it comes into view and
 * keeps it; `image` is the file name, which changes when the picture does.
 */
const ItemImage: React.FC<{ itemId: string; image: string; className?: string; alt?: string; fallback?: React.ReactNode }> = ({ itemId, image, className, alt = '', fallback = null }) => {
  const [missing, setMissing] = useState(''), src = apiService.itemImageUrl(itemId, image);
  return missing === src ? <>{fallback}</> : <img src={src} alt={alt} className={className} loading="lazy" decoding="async" onError={() => setMissing(src)} />;
};

export default ItemImage;

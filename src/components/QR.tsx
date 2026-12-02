import { useEffect, useState } from 'react';

/** QR code as crisp SVG (dark modules on white so every phone camera reads it). */
export function QR({ text, size = 180, className }: { text: string; size?: number; className?: string }) {
  const [svg, setSvg] = useState('');
  useEffect(() => {
    // the QR library loads only when a code is first shown
    import('qrcode').then((QRCode) => QRCode.toString(text, { type: 'svg', margin: 1, errorCorrectionLevel: 'M', color: { dark: '#07090a', light: '#ffffff' } })
      .then(setSvg)).catch(() => setSvg(''));
  }, [text]);
  return <div className={className} style={size ? { width: size, height: size } : undefined} aria-label="QR code" role="img" dangerouslySetInnerHTML={{ __html: svg.replace('<svg', '<svg width="100%" height="100%"') }} />;
}

export const appBase = () => `${location.origin}${location.pathname}`;
export const joinLink = (code: string) => `${appBase()}#/join/${code}`;
export const tvLink = (code: string) => `${appBase()}#/tv/${code}`;

import React, { useEffect, useRef, useState } from 'react';
import Modal from './Modal.tsx';
import { Button, Field, Notice, inputCls } from './ui.tsx';

const FORMATS = ['qr_code', 'code_128', 'code_39', 'ean_13', 'data_matrix'];
type Reader = (video: HTMLVideoElement) => Promise<string | null>;
/** The browser reads codes itself where it can; otherwise a small reader for QR codes is loaded. */
const makeReader = async (): Promise<Reader> => {
  const Detector = (window as any).BarcodeDetector, able: string[] = Detector ? await Detector.getSupportedFormats().catch(() => []) : [];
  if (able.includes('qr_code')) { const d = new Detector({ formats: FORMATS.filter(f => able.includes(f)) }); return async v => (await d.detect(v))[0]?.rawValue || null; }
  const jsQR = (await import('jsqr')).default, canvas = document.createElement('canvas'), ctx = canvas.getContext('2d', { willReadFrequently: true })!;
  return async (v) => {
    const scale = Math.min(1, 640 / v.videoWidth);
    canvas.width = Math.round(v.videoWidth * scale); canvas.height = Math.round(v.videoHeight * scale);
    ctx.drawImage(v, 0, 0, canvas.width, canvas.height);
    return jsQR(ctx.getImageData(0, 0, canvas.width, canvas.height).data, canvas.width, canvas.height)?.data || null;
  };
};

/** Read labels with the camera. The same code counts again only after it was out of sight for a moment. */
const Camera: React.FC<{ onCode: (code: string) => void }> = ({ onCode }) => {
  const video = useRef<HTMLVideoElement>(null), latest = useRef(onCode);
  latest.current = onCode;
  const [problem, setProblem] = useState('');
  useEffect(() => {
    let alive = true, stream: MediaStream | null = null, timer = 0, last = '', seen = 0;
    const start = async () => {
      if (!navigator.mediaDevices?.getUserMedia) throw new Error('The camera only works when this system is opened with a secure address (https).');
      const [s, read] = await Promise.all([navigator.mediaDevices.getUserMedia({ video: { facingMode: 'environment' } }), makeReader()]);
      stream = s;
      if (!alive || !video.current) { s.getTracks().forEach(t => t.stop()); return; }
      video.current.srcObject = s;
      await video.current.play();
      const look = async () => {
        if (!alive || !video.current) return;
        const code = video.current.videoWidth ? await read(video.current).catch(() => null) : null;
        if (code && alive) { if (code !== last || Date.now() - seen > 2500) { navigator.vibrate?.(60); latest.current(code); } last = code; seen = Date.now(); }
        timer = window.setTimeout(look, 180);
      };
      look();
    };
    start().catch(e => { if (alive) setProblem(e?.name === 'NotAllowedError' ? 'The camera is blocked. Allow it for this page in the browser.' : e?.name === 'NotFoundError' ? 'This device has no camera.' : e?.message || 'The camera could not be started.'); });
    return () => { alive = false; clearTimeout(timer); stream?.getTracks().forEach(t => t.stop()); };
  }, []);
  if (problem) return <Notice tone="warning">{problem} You can type the number, or use a scanner that is plugged in.</Notice>;
  return <video ref={video} muted playsInline aria-label="Camera" className="w-full max-h-72 object-cover rounded-xl bg-slate-900"></video>;
};

/** Scan a label or type its number. Stays open until it is closed, so several can be read one after the other. */
const ScanDialog: React.FC<{ title?: string; onCode: (code: string) => void; onClose: () => void; children?: React.ReactNode }> = ({ title = 'Scan a label', onCode, onClose, children }) => {
  const [text, setText] = useState('');
  return (
    <Modal title={title} size="sm" onClose={onClose}>
      <div className="space-y-5">
        <Camera onCode={onCode} />
        {children}
        <form onSubmit={e => { e.preventDefault(); if (text.trim()) { onCode(text.trim()); setText(''); } }} className="flex items-end gap-3">
          <Field label="Asset tag or serial number" className="flex-1"><input className={inputCls} autoComplete="off" value={text} onChange={e => setText(e.target.value)} /></Field>
          <Button type="submit" tone="secondary" disabled={!text.trim()}>Enter</Button>
        </form>
      </div>
    </Modal>
  );
};
export default ScanDialog;

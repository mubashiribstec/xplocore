import React, { useState } from 'react';
import toast from 'react-hot-toast';
import Modal from './Modal.tsx';
import { Button, Notice } from './ui.tsx';

/** A one-time password link to hand over. */
const ResetLinkModal: React.FC<{ link: string; username: string; emailed: boolean; email: string | null; onClose: () => void }> = ({ link, username, emailed, email, onClose }) => {
  const [copied, setCopied] = useState(false);
  const copy = async () => { try { await navigator.clipboard.writeText(link); setCopied(true); toast.success('Link copied'); } catch { toast.error('Select the link and copy it yourself'); } };
  return (
    <Modal title={`Password link for ${username}`} size="sm" onClose={onClose}>
      <div className="space-y-5">
        <p className="text-sm text-slate-600">Send this link to the person, for example by chat. They choose a new password with it. It works once, for one hour.</p>
        {emailed && email && <Notice tone="success">The link was also sent to {email}.</Notice>}
        <p className="bg-slate-50 border border-slate-200 rounded-xl p-3 font-mono text-xs break-all select-all">{link}</p>
        <div className="flex justify-end gap-3"><Button tone="secondary" onClick={onClose}>Close</Button><Button icon={copied ? 'fa-check' : 'fa-copy'} onClick={copy}>{copied ? 'Copied' : 'Copy link'}</Button></div>
      </div>
    </Modal>
  );
};
export default ResetLinkModal;

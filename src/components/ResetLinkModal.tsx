
import React, { useState } from 'react';
import toast from 'react-hot-toast';
import Modal from './Modal.tsx';

interface ResetLinkModalProps {
  link: string;
  username: string;
  emailed: boolean;
  email: string | null;
  onClose: () => void;
}

const ResetLinkModal: React.FC<ResetLinkModalProps> = ({ link, username, emailed, email, onClose }) => {
  const [copied, setCopied] = useState(false);

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(link);
      setCopied(true);
      toast.success('Reset link copied');
      setTimeout(() => setCopied(false), 2000);
    } catch {
      toast.error('Copy failed');
    }
  };

  return (
    <Modal title={`Reset link for ${username}`} onClose={onClose}>
      <div className="space-y-4">
        <p className="text-xs text-slate-500">
          Share this link with the user (e.g. via chat). It is valid for <strong>1 hour</strong>.
          The user will be able to choose a new password.
        </p>
        {emailed && email && (
          <div className="text-xs font-bold text-emerald-700 bg-emerald-50 border border-emerald-100 rounded-xl p-3">
            <i className="fas fa-paper-plane mr-2"></i>
            We also emailed the link to <span className="font-mono">{email}</span>.
          </div>
        )}
        <div className="bg-slate-50 border border-slate-100 rounded-xl p-3 font-mono text-xs break-all select-all">
          {link}
        </div>
        <div className="flex gap-3">
          <button type="button" onClick={onClose} className="flex-1 py-3 bg-slate-100 text-slate-600 rounded-2xl font-bold">Close</button>
          <button type="button"
            onClick={copy}
            className={`flex-1 py-3 ${copied ? 'bg-emerald-600' : 'bg-primary-600'} text-white rounded-xl font-bold`}
          >
            {copied ? <><i className="fas fa-check mr-2"></i>Copied</> : <><i className="fas fa-copy mr-2"></i>Copy link</>}
          </button>
        </div>
      </div>
    </Modal>
  );
};

export default ResetLinkModal;

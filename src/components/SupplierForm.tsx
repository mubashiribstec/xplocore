import React, { useState } from 'react';
import { Supplier } from '../types.ts';
import { Field, SubmitButton, inputCls } from './ui.tsx';

interface SupplierFormProps {
  initialData?: Supplier;
  onSubmit: (data: Partial<Supplier>) => void;
  busy?: boolean;
}

const SupplierForm: React.FC<SupplierFormProps> = ({ initialData, onSubmit, busy }) => {
  const [f, setF] = useState({
    name: initialData?.name || '',
    contact_person: initialData?.contact_person || '',
    email: initialData?.email || '',
    phone: initialData?.phone || '',
    address: initialData?.address || '',
    category: initialData?.category || '',
    rating: String(initialData?.rating ?? 5)
  });
  const set = (k: keyof typeof f) => (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) => setF({ ...f, [k]: e.target.value });

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    onSubmit({ ...f, name: f.name.trim(), rating: Math.min(5, Math.max(1, Number(f.rating) || 5)) });
  };

  return (
    <form onSubmit={handleSubmit} className="space-y-5">
      <Field label="Supplier name"><input required maxLength={255} className={inputCls} value={f.name} onChange={set('name')} placeholder="Acme Corp" /></Field>
      <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
        <Field label="Contact person"><input maxLength={100} className={inputCls} value={f.contact_person} onChange={set('contact_person')} /></Field>
        <Field label="Category"><input maxLength={100} className={inputCls} value={f.category} onChange={set('category')} placeholder="e.g. Hardware" /></Field>
        <Field label="Email"><input type="email" maxLength={100} className={inputCls} value={f.email} onChange={set('email')} /></Field>
        <Field label="Phone"><input maxLength={50} className={inputCls} value={f.phone} onChange={set('phone')} /></Field>
        <Field label="Address" className="md:col-span-2"><textarea rows={2} className={inputCls} value={f.address} onChange={set('address')} /></Field>
        <Field label="Rating (1-5)"><input type="number" min={1} max={5} step={1} className={inputCls} value={f.rating} onChange={set('rating')} /></Field>
      </div>
      <SubmitButton busy={busy} icon="fa-truck">{initialData?.id ? 'Save supplier' : 'Add supplier'}</SubmitButton>
    </form>
  );
};

export default SupplierForm;

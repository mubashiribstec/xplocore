import React from 'react';
import { InventoryItem, Department } from '../types.ts';
import PurchaseForm from './PurchaseForm.tsx';

interface DirectAssetFormProps {
  onSubmit: (item: Partial<InventoryItem>, batch?: { quantity: number; serials: string[] }) => void;
  departments: Department[];
  busy?: boolean;
}

/** Add an asset that is already in hand (goes straight to AVAILABLE, no purchase order). */
const DirectAssetForm: React.FC<DirectAssetFormProps> = ({ onSubmit, departments, busy }) => (
  <PurchaseForm mode="direct" onSubmit={onSubmit} suppliers={[]} departments={departments} busy={busy} />
);

export default DirectAssetForm;

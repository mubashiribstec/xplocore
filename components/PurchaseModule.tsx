
import React, { useState } from 'react';
import { InventoryItem, ItemStatus, PersonalBudget, Department, Supplier } from '../types.ts';
import GenericListView from './GenericListView.tsx';
import Modal from './Modal.tsx';
import PurchaseForm from './PurchaseForm.tsx';

interface PurchaseModuleProps {
    items: InventoryItem[];
    onUpdate: () => void;
    onAdd: (item: InventoryItem) => void;
    budgets: PersonalBudget[];
    departments: Department[];
    suppliers: Supplier[];
}

const PurchaseModule: React.FC<PurchaseModuleProps> = ({ items, onUpdate, onAdd, budgets, departments, suppliers }) => {
    const [isModalOpen, setIsModalOpen] = useState(false);

    // Filter only items with status PURCHASED
    const purchasedItems = items.filter(i => i.status === ItemStatus.PURCHASED);

    // Sort by newest purchase date
    const sortedItems = [...purchasedItems].sort((a, b) =>
        new Date(b.purchaseDate).getTime() - new Date(a.purchaseDate).getTime()
    );

    const handlePurchaseSubmit = (newItem: InventoryItem) => {
        // Force status to PURCHASED for new purchases in this module
        const itemWithStatus = { ...newItem, status: ItemStatus.PURCHASED };
        onAdd(itemWithStatus);
        setIsModalOpen(false);
    };

    return (
        <div className="space-y-6 animate-fadeIn">
            <div className="bg-white p-8 rounded-3xl border border-slate-100 shadow-sm flex flex-col md:flex-row items-center justify-between gap-6">
                <div className="flex items-center gap-6">
                    <div className="w-16 h-16 bg-violet-50 rounded-2xl flex items-center justify-center text-violet-600 text-3xl border border-violet-100">
                        <i className="fas fa-shopping-cart"></i>
                    </div>
                    <div>
                        <h3 className="text-xl font-bold text-slate-800 poppins">Procurement & Purchases</h3>
                        <p className="text-slate-500 font-medium">Manage new acquisitions and purchase orders</p>
                    </div>
                </div>
                <button
                    onClick={() => setIsModalOpen(true)}
                    className="px-8 py-4 bg-violet-600 text-white rounded-2xl font-bold hover:bg-violet-700 shadow-lg shadow-violet-100 transition flex items-center gap-2"
                >
                    <i className="fas fa-plus-circle"></i>
                    New Purchase Order
                </button>
            </div>

            <GenericListView
                title="Recent Purchases"
                icon="fa-receipt"
                items={sortedItems}
                columns={['purchaseDate', 'name', 'category', 'cost', 'supplier', 'budget_id']}
            />

            {isModalOpen && (
                <Modal title="Execute New Purchase" onClose={() => setIsModalOpen(false)}>
                    <PurchaseForm
                        onSubmit={handlePurchaseSubmit}
                        suppliers={suppliers}
                        locations={[]}
                        departments={departments}
                        budgets={budgets} // Pass budgets here
                    />
                </Modal>
            )}
        </div>
    );
};

export default PurchaseModule;


import React from 'react';

interface AssetEntrySelectionProps {
    onReceivePurchase: () => void;
    onDirectEntry: () => void;
    onCancel: () => void;
}

const AssetEntrySelection: React.FC<AssetEntrySelectionProps> = ({ onReceivePurchase, onDirectEntry, onCancel }) => {
    return (
        <div className="space-y-6">
            <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
                <button type="button"
                    onClick={onReceivePurchase}
                    className="p-6 bg-violet-50 hover:bg-violet-100 border border-violet-100 rounded-xl transition group text-left"
                >
                    <div className="w-14 h-14 bg-violet-100 rounded-2xl flex items-center justify-center text-violet-700 text-2xl mb-4 group-hover:scale-110 transition">
                        <i className="fas fa-file-import"></i>
                    </div>
                    <h3 className="text-lg font-bold text-slate-800 mb-2">Receive from Purchase</h3>
                    <p className="text-sm text-slate-600 text-sm">Add items that were ordered through the Procurement module. Updates movement and inventory automatically.</p>
                </button>

                <button type="button"
                    onClick={onDirectEntry}
                    className="p-6 bg-slate-50 hover:bg-slate-100 border border-slate-100 rounded-xl transition group text-left"
                >
                    <div className="w-14 h-14 bg-slate-100 rounded-2xl flex items-center justify-center text-slate-500 text-2xl mb-4 group-hover:scale-110 transition">
                        <i className="fas fa-edit"></i>
                    </div>
                    <h3 className="text-lg font-bold text-slate-800 mb-2">Direct Stock Entry</h3>
                    <p className="text-sm text-slate-600 text-sm">Manually add existing assets or donations. Does not link to a purchase order or budget.</p>
                </button>
            </div>

            <div className="text-center pt-2">
                <button type="button" onClick={onCancel} className="text-sm font-bold text-slate-500 hover:text-slate-600 transition">Cancel Operation</button>
            </div>
        </div>
    );
};

export default AssetEntrySelection;

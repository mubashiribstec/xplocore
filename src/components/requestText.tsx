import React from 'react';
import { AssetRequest } from '../types.ts';
import { labelOf } from '../lib/lists.ts';
import { StatusBadge } from './ui.tsx';

type About = Pick<AssetRequest, 'kind' | 'category' | 'item_name' | 'details'>;
const what = (r: About) => r.item_name || (r.category && labelOf('ASSET_CATEGORY', r.category)) || (r.details || '').split('\n')[0].slice(0, 60) || 'something';
/** What a request is about, for the people who handle it … */
export const requestTitle = (r: About) => ({ ITEM: `Needs ${what(r)}`, PROBLEM: `Problem with ${what(r)}`, RETURN: `Gives back ${what(r)}`, LOST: `Cannot find ${what(r)}` }[r.kind] || what(r));
/** … and for the person who asked. */
export const ownTitle = (r: About) => ({ ITEM: `I need ${what(r)}`, PROBLEM: `Problem with ${what(r)}`, RETURN: `I give back ${what(r)}`, LOST: `I cannot find ${what(r)}` }[r.kind] || what(r));
export const RequestBadge: React.FC<{ status: AssetRequest['status'] }> = ({ status }) => <StatusBadge status={status} label={{ PENDING: 'Waiting', ACCEPTED: 'Being worked on', DONE: 'Done', REJECTED: 'Declined', CANCELLED: 'Withdrawn' }[status]} />;

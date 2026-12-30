'use strict';

/** "dell sara" finds rows where every word appears in some column, in any order. */
const words = (q) => String(q || '').trim().split(/\s+/).filter(Boolean).slice(0, 6);
const like = (w) => `%${w.replace(/[\\%_]/g, c => `\\${c}`)}%`;

/** WHERE fragment for the given columns, or null when there is nothing to look for. */
const searchWhere = (columns, q, alias = '') => {
  const list = words(q), a = alias ? `${alias}.` : '';
  if (!list.length || !columns.length) return null;
  return {
    sql: list.map(() => `(${columns.map(c => `${a}\`${c}\` LIKE ?`).join(' OR ')})`).join(' AND '),
    params: list.flatMap(w => columns.map(() => like(w)))
  };
};

module.exports = { words, searchWhere };

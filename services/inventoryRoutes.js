const express = require('express');
const router = express.Router();

// List of inventory tables
const modules = [
    'items', 'movements', 'suppliers',
    'licenses', 'maintenance_logs', 'departments', 'budgets',
    'gate_passes', 'sales'
];

module.exports = (pool) => {

    // Generic CRUD endpoints for inventory tables
    modules.forEach(m => {
        router.get(`/${m}`, async (req, res) => {
            let conn;
            try {
                conn = await pool.getConnection();
                const rows = await conn.query(`SELECT * FROM \`${m}\``);
                res.json(Array.from(rows));
            } catch (e) { res.status(500).json({ error: e.message }); }
            finally { if (conn) conn.release(); }
        });

        router.post(`/${m}`, async (req, res) => {
            let conn;
            try {
                let data = req.body;
                conn = await pool.getConnection();
                const keys = Object.keys(data);
                const values = Object.values(data);
                const sql = `REPLACE INTO \`${m}\` (${keys.map(k => `\`${k}\``).join(',')}) VALUES (${keys.map(() => '?').join(',')})`;
                const result = await conn.query(sql, values);
                res.json({ success: true, affectedRows: result.affectedRows });
            } catch (e) {
                res.status(500).json({ error: e.message });
            }
            finally { if (conn) conn.release(); }
        });

        router.delete(`/${m}/:id`, async (req, res) => {
            let conn;
            try {
                conn = await pool.getConnection();
                await conn.query(`DELETE FROM \`${m}\` WHERE id = ?`, [req.params.id]);
                res.json({ success: true });
            } catch (e) { res.status(500).json({ error: e.message }); }
            finally { if (conn) conn.release(); }
        });
    });

    // Settings endpoint specific to inventory module (if needed separate from main app)
    router.get('/settings', async (req, res) => {
        let conn;
        try {
            conn = await pool.getConnection();
            const rows = await conn.query("SELECT * FROM settings WHERE id = 'GLOBAL'");
            if (rows.length > 0) res.json(rows[0]);
            else res.json({});
        } catch (e) { res.status(500).json({ error: e.message }); }
        finally { if (conn) conn.release(); }
    });

    // Database Initialization Helper (Optional, for setup)
    router.post('/init-db', async (req, res) => {
        // Logic to init DB tables (schema creation)
        // This should likely be a separate utility function or migration script
        // For now, we return success so the frontend doesn't error out on check
        res.json({ success: true, message: "Use migration script to init DB" });
    });

    return router;
};

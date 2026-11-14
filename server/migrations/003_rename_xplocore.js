'use strict';

// The product was renamed to XploCore. Installations that still show the old
// default name get the new one; a name the administrator chose is kept.
module.exports = {
  version: 3,
  name: 'rename_xplocore',
  async up(conn) {
    await conn.query("ALTER TABLE settings ALTER COLUMN software_name SET DEFAULT 'XploCore'");
    await conn.query(
      "UPDATE settings SET software_name = 'XploCore' WHERE software_name IS NULL OR software_name IN ('SmartStock Enterprise', 'SmartStock HR Enterprise', 'SmartStock HR', '')"
    );
  }
};

-- 20260926120000 used DROP CONSTRAINT, but shipments_order_id_key was created as a unique INDEX,
-- so it survived and still blocks multiple shipments per order.
DROP INDEX IF EXISTS "shipments_order_id_key";

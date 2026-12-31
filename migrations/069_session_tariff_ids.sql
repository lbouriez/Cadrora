-- Keep the strict bilingual copy understood by older Workers byte-for-byte.
-- A pair of translations shares one opaque package ID. Extra rows in old
-- asymmetric lists have no translation in the shorter list.
ALTER TABLE site_services ADD COLUMN tariff_ids TEXT
  CHECK (tariff_ids IS NULL OR (json_valid(tariff_ids) AND json_type(tariff_ids, '$.ids') IS 'array'));

UPDATE site_services SET tariff_ids = (
  SELECT json_object('ids', json_group_array(lower(hex(randomblob(16)))))
  FROM json_each(copy_json, CASE WHEN coalesce(json_array_length(copy_json, '$.en.tariffs'), 0)
    > coalesce(json_array_length(copy_json, '$.fr.tariffs'), 0) THEN '$.en.tariffs' ELSE '$.fr.tariffs' END)
) WHERE json_array_length(copy_json, '$.fr.tariffs') > 0 OR json_array_length(copy_json, '$.en.tariffs') > 0;

-- The same rule covers new sessions, pre-upgrade archives and older writers.
-- Restoring an archive with existing IDs preserves them.
CREATE TRIGGER site_service_insert_tariff_ids
AFTER INSERT ON site_services
WHEN NEW.tariff_ids IS NULL AND (json_array_length(NEW.copy_json, '$.fr.tariffs') > 0
  OR json_array_length(NEW.copy_json, '$.en.tariffs') > 0)
BEGIN
  UPDATE site_services SET tariff_ids = (
    SELECT json_object('ids', json_group_array(lower(hex(randomblob(16)))))
    FROM json_each(NEW.copy_json, CASE WHEN coalesce(json_array_length(NEW.copy_json, '$.en.tariffs'), 0)
      > coalesce(json_array_length(NEW.copy_json, '$.fr.tariffs'), 0) THEN '$.en.tariffs' ELSE '$.fr.tariffs' END)
  ) WHERE id = NEW.id;
END;

-- Older code cannot identify the edited packages. Retire old links after a
-- change to either list instead of silently assigning them to another row.
-- A matching modern edit writes its own map with a fresh write marker.
CREATE TRIGGER site_service_update_tariff_ids
AFTER UPDATE OF copy_json ON site_services
WHEN NEW.tariff_ids IS OLD.tariff_ids AND (
  json_extract(NEW.copy_json, '$.fr.tariffs') IS NOT json_extract(OLD.copy_json, '$.fr.tariffs')
  OR json_extract(NEW.copy_json, '$.en.tariffs') IS NOT json_extract(OLD.copy_json, '$.en.tariffs'))
BEGIN
  UPDATE site_services SET tariff_ids = (
    SELECT CASE WHEN count(*) > 0 THEN json_object('ids', json_group_array(lower(hex(randomblob(16))))) END
    FROM json_each(NEW.copy_json, CASE WHEN coalesce(json_array_length(NEW.copy_json, '$.en.tariffs'), 0)
      > coalesce(json_array_length(NEW.copy_json, '$.fr.tariffs'), 0) THEN '$.en.tariffs' ELSE '$.fr.tariffs' END)
  ) WHERE id = NEW.id;
END;

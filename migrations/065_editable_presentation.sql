-- Keep optional presentation fields separate from strict documents read by earlier Workers.
ALTER TABLE site_settings ADD COLUMN contact_copy TEXT
  CHECK (contact_copy IS NULL OR (json_valid(contact_copy) AND json_type(contact_copy) = 'object'));

ALTER TABLE site_services ADD COLUMN mobile_photo_focus TEXT
  CHECK (mobile_photo_focus IS NULL OR (
    json_valid(mobile_photo_focus) AND
    json_type(mobile_photo_focus, '$.x') IS 'integer' AND
    json_type(mobile_photo_focus, '$.y') IS 'integer' AND
    json_extract(mobile_photo_focus, '$.x') BETWEEN 0 AND 100 AND
    json_extract(mobile_photo_focus, '$.y') BETWEEN 0 AND 100
  ));

-- A change to the fine adjustment alone invalidates drafts too.
DROP TRIGGER site_service_edit_revision;
CREATE TRIGGER site_service_edit_revision
AFTER UPDATE OF sort_order, enabled, show_on_home, copy_json, booking_url, photo_alignment,
  mobile_photo_alignment, mobile_photo_focus, image_revision ON site_services
BEGIN
  UPDATE site_services SET edit_revision = OLD.edit_revision + 1 WHERE id = NEW.id;
END;

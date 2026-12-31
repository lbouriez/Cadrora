-- Keep the editor revision independent of image URLs and wall-clock precision.
-- Cover removal, automatic withdrawal and example reset must fence old editors too.
ALTER TABLE portfolio_collections ADD COLUMN edit_revision INTEGER NOT NULL DEFAULT 1 CHECK (edit_revision > 0);
ALTER TABLE site_services ADD COLUMN edit_revision INTEGER NOT NULL DEFAULT 1 CHECK (edit_revision > 0);

CREATE TRIGGER portfolio_collection_edit_revision
AFTER UPDATE OF slug, category_id, copy_json, sort_order, published, cover_photo_id ON portfolio_collections
BEGIN
  UPDATE portfolio_collections SET edit_revision = OLD.edit_revision + 1 WHERE id = NEW.id;
END;

CREATE TRIGGER site_service_edit_revision
AFTER UPDATE OF sort_order, enabled, show_on_home, copy_json, booking_url, photo_alignment,
  mobile_photo_alignment, image_revision ON site_services
BEGIN
  UPDATE site_services SET edit_revision = OLD.edit_revision + 1 WHERE id = NEW.id;
END;

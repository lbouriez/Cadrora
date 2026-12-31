-- Select three examples on Home only for a pristine eight-session catalog.
-- Existing installations and every subsequent owner decision remain authoritative.
UPDATE site_services
SET show_on_home = CASE WHEN id IN ('wedding', 'family', 'portrait') THEN 1 ELSE 0 END
WHERE id IN ('wedding','family','brand','corporate','children','maternity','portrait','couples')
  AND EXISTS (SELECT 1 FROM site_settings
    WHERE id = 1 AND site_name = 'Cadrora' AND default_language = 'fr'
      AND updated_at = '2026-09-20T00:00:00.000Z')
  AND (SELECT COUNT(*) FROM site_services
    WHERE id NOT IN ('home-hero','about-hero')) = 8
  AND (SELECT COUNT(*) FROM site_services
    WHERE is_builtin = 1 AND enabled = 1 AND show_on_home = 1
      AND copy_json IS NULL AND image_revision = 0
      AND pending_image_revision IS NULL AND updated_at = created_at
      AND id IN ('wedding','family','brand','corporate','children','maternity','portrait','couples')) = 8;

-- Seed a new standalone site only while the migration-002 singleton is untouched.
UPDATE site_settings
SET site_name = 'Studio photo', default_language = 'fr', updated_at = '2026-09-26T00:00:00.000Z'
WHERE id = 1 AND site_name = 'Cadrora' AND default_language = 'fr'
  AND updated_at = '2026-09-20T00:00:00.000Z';

UPDATE site_settings
SET site_copy = json_object(
  'fr', json_object('description', 'Studio photo, portraits et galeries privées.', 'footerTagline', 'Des photographies faites pour durer.'),
  'en', json_object('description', 'Photo studio, portraits and private galleries.', 'footerTagline', 'Photographs made to be remembered.')
)
WHERE id = 1 AND site_copy IS NULL;

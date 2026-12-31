-- Keep the introduction document readable by Workers with the original strict
-- schema. The two new owner options are stored alongside that document.
ALTER TABLE site_settings ADD COLUMN home_hero_mobile_alignment TEXT
  CHECK (home_hero_mobile_alignment IN ('center', 'left', 'right', 'top', 'bottom'));
ALTER TABLE site_settings ADD COLUMN home_hero_demo_buttons TEXT NOT NULL DEFAULT '[]'
  CHECK (json_valid(home_hero_demo_buttons) AND json_type(home_hero_demo_buttons) = 'array');

-- Preserve the one shortcut the previous release recognized. An explicit
-- section link with other labels remains a section. No runtime label matching.
UPDATE site_settings SET home_hero_demo_buttons = '[0]'
WHERE json_valid(home_hero_copy)
  AND json_extract(home_hero_copy, '$.buttons[0].href') = '#demo'
  AND json_extract(home_hero_copy, '$.buttons[0].variant') = 'primary'
  AND json_extract(home_hero_copy, '$.buttons[0].labels.fr') = 'Ouvrir la galerie démo'
  AND json_extract(home_hero_copy, '$.buttons[0].labels.en') = 'Open demo gallery';

-- Also normalize pre-upgrade backup rows and writes by the preceding Worker
-- while the old and new versions coexist. No media revision or copy changes.
CREATE TRIGGER home_hero_restore_options AFTER INSERT ON site_settings
WHEN json_valid(NEW.home_hero_copy)
 AND json_type(NEW.home_hero_copy, '$.mobilePhotoAlignment') IS NOT NULL
BEGIN
  UPDATE site_settings SET
    home_hero_mobile_alignment = json_extract(NEW.home_hero_copy, '$.mobilePhotoAlignment'),
    home_hero_copy = json_remove(NEW.home_hero_copy, '$.mobilePhotoAlignment')
  WHERE id = NEW.id;
END;

CREATE TRIGGER home_hero_split_options AFTER UPDATE OF home_hero_copy ON site_settings
WHEN json_valid(NEW.home_hero_copy)
 AND json_type(NEW.home_hero_copy, '$.mobilePhotoAlignment') IS NOT NULL
BEGIN
  UPDATE site_settings SET
    home_hero_mobile_alignment = json_extract(NEW.home_hero_copy, '$.mobilePhotoAlignment'),
    home_hero_copy = json_remove(NEW.home_hero_copy, '$.mobilePhotoAlignment')
  WHERE id = NEW.id;
END;

UPDATE site_settings SET home_hero_copy = home_hero_copy
WHERE json_valid(home_hero_copy)
  AND json_type(home_hero_copy, '$.mobilePhotoAlignment') IS NOT NULL;

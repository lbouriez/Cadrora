-- Simulate one round of owner edits on this existing studio only.
-- A fresh installation has no matching owner. Compare each stored field
-- independently, including both languages, and never seed prices, duration,
-- availability, coordinates, media, visibility or order.
-- The 060/065 trigger advances the editor revision on each accepted edit.

UPDATE site_settings
SET contact_copy = '{"fr":{"notice":"Site en préparation · Dates à confirmer","introduction":"Écrivez-moi pour vérifier la date et les conditions de déplacement. Sur la Rive-Sud, le trajet est inclus dans certains forfaits.","emailAction":"Écrire à Giulia"},"en":{"notice":"Site in progress · Ask about dates","introduction":"Email me to check dates and travel arrangements. Some packages include travel on the South Shore.","emailAction":"Email Giulia"}}',
    updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
WHERE id = 1 AND site_name = 'Atelier Giulia' AND contact_email = 'photos@ateliergiulia.com'
  AND contact_copy IS NULL AND construction_notice_enabled = 1;

-- Family. Keep the existing services and remove the list of unrelated categories.

UPDATE site_services
SET copy_json = json_set(copy_json, '$.fr.title', 'En famille'),
    updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
WHERE id = 'family' AND show_on_home = 1
  AND json_extract(copy_json, '$.fr.title') = 'Portraits et familles'
  AND EXISTS (SELECT 1 FROM site_settings WHERE id = 1 AND site_name = 'Atelier Giulia' AND contact_email = 'photos@ateliergiulia.com');

UPDATE site_services
SET copy_json = json_set(copy_json, '$.fr.shortDescription', 'Des portraits sur le vif.'),
    updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
WHERE id = 'family' AND show_on_home = 1
  AND json_extract(copy_json, '$.fr.shortDescription') = 'Des séances détendues construites autour du mouvement, de la proximité et des petits gestes qui rendent une famille unique.'
  AND EXISTS (SELECT 1 FROM site_settings WHERE id = 1 AND site_name = 'Atelier Giulia' AND contact_email = 'photos@ateliergiulia.com');

UPDATE site_services
SET copy_json = json_set(copy_json, '$.fr.description', 'Un bisou sur la joue, une petite main qui s’accroche. Je photographie les gestes qui font votre famille, en vous laissant bouger et jouer ensemble.'),
    updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
WHERE id = 'family' AND show_on_home = 1
  AND json_extract(copy_json, '$.fr.description') = 'Des séances détendues construites autour du mouvement, de la proximité et des petits gestes qui rendent une famille unique.'
  AND EXISTS (SELECT 1 FROM site_settings WHERE id = 1 AND site_name = 'Atelier Giulia' AND contact_email = 'photos@ateliergiulia.com');

UPDATE site_services
SET copy_json = json_set(copy_json, '$.fr.points', json('["Des conseils simples pour rester naturels","Galerie protégée facile à partager"]')),
    updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
WHERE id = 'family' AND show_on_home = 1
  AND json_extract(copy_json, '$.fr.points') = json('["Famille, couple, maternité et nouveau-né","Des conseils simples pour rester naturels","Galerie protégée facile à partager"]')
  AND EXISTS (SELECT 1 FROM site_settings WHERE id = 1 AND site_name = 'Atelier Giulia' AND contact_email = 'photos@ateliergiulia.com');

UPDATE site_services
SET copy_json = json_set(copy_json, '$.en.title', 'Family'),
    updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
WHERE id = 'family' AND show_on_home = 1
  AND json_extract(copy_json, '$.en.title') = 'Portraits & families'
  AND EXISTS (SELECT 1 FROM site_settings WHERE id = 1 AND site_name = 'Atelier Giulia' AND contact_email = 'photos@ateliergiulia.com');

UPDATE site_services
SET copy_json = json_set(copy_json, '$.en.shortDescription', 'Candid portraits together.'),
    updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
WHERE id = 'family' AND show_on_home = 1
  AND json_extract(copy_json, '$.en.shortDescription') = 'Relaxed sessions built around movement, closeness, and the small gestures that make a family recognizable.'
  AND EXISTS (SELECT 1 FROM site_settings WHERE id = 1 AND site_name = 'Atelier Giulia' AND contact_email = 'photos@ateliergiulia.com');

UPDATE site_services
SET copy_json = json_set(copy_json, '$.en.description', 'A kiss on the cheek, a little hand holding on. I photograph the gestures that make your family yours, giving you room to move and play together.'),
    updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
WHERE id = 'family' AND show_on_home = 1
  AND json_extract(copy_json, '$.en.description') = 'Relaxed sessions built around movement, closeness, and the small gestures that make a family recognizable.'
  AND EXISTS (SELECT 1 FROM site_settings WHERE id = 1 AND site_name = 'Atelier Giulia' AND contact_email = 'photos@ateliergiulia.com');

UPDATE site_services
SET copy_json = json_set(copy_json, '$.en.points', json('["Simple guidance to help you feel at ease","Protected gallery for easy sharing"]')),
    updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
WHERE id = 'family' AND show_on_home = 1
  AND json_extract(copy_json, '$.en.points') = json('["Family, couple, maternity, and newborn sessions","Simple guidance to help you feel at ease","Protected gallery for easy sharing"]')
  AND EXISTS (SELECT 1 FROM site_settings WHERE id = 1 AND site_name = 'Atelier Giulia' AND contact_email = 'photos@ateliergiulia.com');

UPDATE site_services
SET mobile_photo_focus = '{"x":58,"y":50}',
    updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
WHERE id = 'family' AND show_on_home = 1 AND image_revision = 6
  AND photo_alignment = 'top' AND mobile_photo_alignment IS NULL AND mobile_photo_focus IS NULL
  AND EXISTS (SELECT 1 FROM site_settings WHERE id = 1 AND site_name = 'Atelier Giulia' AND contact_email = 'photos@ateliergiulia.com');

-- Keep names short enough for the owner’s phone layout.

UPDATE site_services
SET copy_json = json_set(copy_json, '$.fr.title', 'Portraits'),
    updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
WHERE id = 'portrait' AND show_on_home = 1
  AND json_extract(copy_json, '$.fr.title') = 'Photographie de portraits'
  AND EXISTS (SELECT 1 FROM site_settings WHERE id = 1 AND site_name = 'Atelier Giulia' AND contact_email = 'photos@ateliergiulia.com');

UPDATE site_services
SET copy_json = json_set(copy_json, '$.en.title', 'Portraits'),
    updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
WHERE id = 'portrait' AND show_on_home = 1
  AND json_extract(copy_json, '$.en.title') = 'Portrait photography'
  AND EXISTS (SELECT 1 FROM site_settings WHERE id = 1 AND site_name = 'Atelier Giulia' AND contact_email = 'photos@ateliergiulia.com');

UPDATE site_services
SET copy_json = json_set(copy_json, '$.fr.title', 'À deux'),
    updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
WHERE id = 'couples' AND show_on_home = 1
  AND json_extract(copy_json, '$.fr.title') = 'Photographie de couples'
  AND EXISTS (SELECT 1 FROM site_settings WHERE id = 1 AND site_name = 'Atelier Giulia' AND contact_email = 'photos@ateliergiulia.com');

UPDATE site_services
SET copy_json = json_set(copy_json, '$.en.title', 'Couples'),
    updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
WHERE id = 'couples' AND show_on_home = 1
  AND json_extract(copy_json, '$.en.title') = 'Couples photography'
  AND EXISTS (SELECT 1 FROM site_settings WHERE id = 1 AND site_name = 'Atelier Giulia' AND contact_email = 'photos@ateliergiulia.com');

UPDATE site_services
SET copy_json = json_set(copy_json, '$.fr.title', 'Anniversaire'),
    updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
WHERE id = '5beb3b68-3389-423b-be37-142851a2a2ea' AND show_on_home = 1
  AND json_extract(copy_json, '$.fr.title') = 'Photo d’anniversaire'
  AND EXISTS (SELECT 1 FROM site_settings WHERE id = 1 AND site_name = 'Atelier Giulia' AND contact_email = 'photos@ateliergiulia.com');

UPDATE site_services
SET copy_json = json_set(copy_json, '$.fr.shortDescription', 'Les rires, les bougies, la fête.'),
    updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
WHERE id = '5beb3b68-3389-423b-be37-142851a2a2ea' AND show_on_home = 1
  AND json_extract(copy_json, '$.fr.shortDescription') = 'Un regard discret pour capturer de beaux souvenirs d’anniversaire.'
  AND EXISTS (SELECT 1 FROM site_settings WHERE id = 1 AND site_name = 'Atelier Giulia' AND contact_email = 'photos@ateliergiulia.com');

UPDATE site_services
SET copy_json = json_set(copy_json, '$.en.title', 'Birthdays'),
    updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
WHERE id = '5beb3b68-3389-423b-be37-142851a2a2ea' AND show_on_home = 1
  AND json_extract(copy_json, '$.en.title') = 'Birthday photography'
  AND EXISTS (SELECT 1 FROM site_settings WHERE id = 1 AND site_name = 'Atelier Giulia' AND contact_email = 'photos@ateliergiulia.com');

UPDATE site_services
SET copy_json = json_set(copy_json, '$.en.shortDescription', 'Laughter, candles and cake.'),
    updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
WHERE id = '5beb3b68-3389-423b-be37-142851a2a2ea' AND show_on_home = 1
  AND json_extract(copy_json, '$.en.shortDescription') = 'A discreet eye capturing beautiful birthday memories.'
  AND EXISTS (SELECT 1 FROM site_settings WHERE id = 1 AND site_name = 'Atelier Giulia' AND contact_email = 'photos@ateliergiulia.com');

UPDATE site_services
SET mobile_photo_focus = '{"x":53,"y":72}',
    updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
WHERE id = '5beb3b68-3389-423b-be37-142851a2a2ea' AND show_on_home = 1 AND image_revision = 4
  AND photo_alignment = 'center' AND mobile_photo_alignment IS NULL AND mobile_photo_focus IS NULL
  AND EXISTS (SELECT 1 FROM site_settings WHERE id = 1 AND site_name = 'Atelier Giulia' AND contact_email = 'photos@ateliergiulia.com');

-- Match the English package titles to their existing English price summaries.

UPDATE site_services
SET copy_json = json_set(copy_json, '$.en.tariffs[2].name', 'Complete — “The Whole Story”'),
    updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
WHERE id = 'maternity' AND show_on_home = 1
  AND json_extract(copy_json, '$.en.tariffs[2].name') = 'Complète — “The Whole Story”'
  AND EXISTS (SELECT 1 FROM site_settings WHERE id = 1 AND site_name = 'Atelier Giulia' AND contact_email = 'photos@ateliergiulia.com');

UPDATE site_services
SET copy_json = json_set(copy_json, '$.en.tariffs[2].name', 'Complete — “The Full Story”'),
    updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
WHERE id = 'portrait' AND show_on_home = 1
  AND json_extract(copy_json, '$.en.tariffs[2].name') = 'Complète — “The Full Story”'
  AND EXISTS (SELECT 1 FROM site_settings WHERE id = 1 AND site_name = 'Atelier Giulia' AND contact_email = 'photos@ateliergiulia.com');

UPDATE site_services
SET copy_json = json_set(copy_json, '$.en.tariffs[2].name', 'Complete — “Your Story”'),
    updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
WHERE id = 'couples' AND show_on_home = 1
  AND json_extract(copy_json, '$.en.tariffs[2].name') = 'Complète — “Your Story”'
  AND EXISTS (SELECT 1 FROM site_settings WHERE id = 1 AND site_name = 'Atelier Giulia' AND contact_email = 'photos@ateliergiulia.com');

UPDATE site_services
SET copy_json = json_set(copy_json, '$.en.tariffs[2].name', 'Complete — “The Whole Celebration”'),
    updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
WHERE id = '5beb3b68-3389-423b-be37-142851a2a2ea' AND show_on_home = 1
  AND json_extract(copy_json, '$.en.tariffs[2].name') = 'Complète — “The Whole Celebration”'
  AND EXISTS (SELECT 1 FROM site_settings WHERE id = 1 AND site_name = 'Atelier Giulia' AND contact_email = 'photos@ateliergiulia.com');

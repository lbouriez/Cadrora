-- Public booking destinations are independent of translated text and image revisions.
ALTER TABLE site_services ADD COLUMN booking_url TEXT
  CHECK (booking_url IS NULL OR length(booking_url) BETWEEN 1 AND 2048);

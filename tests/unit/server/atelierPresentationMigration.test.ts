import { readFileSync } from 'node:fs';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { ContactCopySchema, ServiceCopySchema } from '../../../src/shared/schemas';
import { galleryDatabase } from './galleryD1';

const sql = readFileSync('migrations/066_atelier_presentation.sql', 'utf8');
const language = {
  title: 'Portraits et familles',
  shortDescription: 'Des séances détendues construites autour du mouvement, de la proximité et des petits gestes qui rendent une famille unique.',
  description: 'Récit personnalisé.',
  priceRange: 'Prix défini par la propriétaire',
  duration: 'Durée définie par la propriétaire',
  points: ['Famille, couple, maternité et nouveau-né', 'Des conseils simples pour rester naturels', 'Galerie protégée facile à partager'],
};
const copy = { fr: language, en: { ...language, points: ['My own offer'], title: 'Portraits & families', shortDescription: 'On location' } };
let db: ReturnType<typeof galleryDatabase>['sqlite'];
const read = () => db.prepare("SELECT * FROM site_services WHERE id='family'").get();
const settings = () => db.prepare('SELECT * FROM site_settings WHERE id=1').get();
const text = () => ServiceCopySchema.parse(JSON.parse(String(read()?.copy_json)) as unknown);
const contact = () => ContactCopySchema.parse(JSON.parse(String(settings()?.contact_copy)) as unknown);

beforeEach(() => {
  db = galleryDatabase().sqlite;
  db.exec("UPDATE site_settings SET site_name='Atelier Giulia', construction_notice_enabled=1, contact_email='photos@ateliergiulia.com'");
  db.prepare(`UPDATE site_services SET enabled=1, show_on_home=1, image_revision=6, photo_alignment='top',
    mobile_photo_alignment=NULL, booking_url='https://booking.example.test/new', copy_json=? WHERE id='family'`).run(JSON.stringify(copy));
});
afterEach(() => db.close());

describe('owner-editable Atelier presentation (066)', () => {
  it.each(["site_name='Another studio'", "contact_email='another@example.test'", 'contact_email=NULL'])('does not target another owner (%s)', condition => {
    db.exec('UPDATE site_settings SET ' + condition);
    const original = [read(), settings()];
    db.exec(sql);
    expect([read(), settings()]).toEqual(original);
  });

  it('updates each initial value once, preserving the studio’s other edits, fees, media and visibility', () => {
    const original = read();
    db.exec(sql);
    expect(text()).toEqual({ fr: { ...language, title: 'En famille', shortDescription: 'Des portraits sur le vif.', points: language.points.slice(1) },
      en: { ...copy.en, title: 'Family' } });
    expect(read()).toMatchObject({ image_revision: 6, sort_order: original?.sort_order, enabled: 1, show_on_home: 1,
      mobile_photo_focus: '{"x":58,"y":50}', photo_alignment: 'top', booking_url: 'https://booking.example.test/new' });
    expect(Number(read()?.edit_revision)).toBeGreaterThan(Number(original?.edit_revision));
    expect(contact().fr.introduction).toBe(
      'Écrivez-moi pour vérifier la date et les conditions de déplacement. Sur la Rive-Sud, le trajet est inclus dans certains forfaits.',
    );
    expect(contact().en.introduction).toContain('Email me to check dates and travel arrangements.');
    expect(contact().fr.emailAction).toBe('Écrire à Giulia');
    expect(contact().en.emailAction).toBe('Email Giulia');
    const applied = [read(), settings()];
    db.exec(sql);
    expect([read(), settings()]).toEqual(applied);
  });

  it.each(['image_revision=7', "photo_alignment='center'", "mobile_photo_alignment='right'", "mobile_photo_focus='{\"x\":23,\"y\":40}'"])(
    'leaves a different photo or crop alone (%s)', field => {
      db.exec("UPDATE site_services SET " + field + " WHERE id='family'");
      const initial = read();
      db.exec(sql);
      expect(read()?.mobile_photo_focus).toBe(initial?.mobile_photo_focus);
      expect(text().fr.title).toBe('En famille');
    });

  it('does not revive an off-screen card, overwrite changed contact text or enable the notice', () => {
    db.exec("UPDATE site_services SET show_on_home=0 WHERE id='family'");
    db.exec('UPDATE site_settings SET construction_notice_enabled=0');
    const original = [read(), settings()];
    db.exec(sql);
    expect([read(), settings()]).toEqual(original);
    const draft = { notice: 'A', introduction: 'B', emailAction: 'C' };
    db.prepare('UPDATE site_settings SET construction_notice_enabled=1, contact_copy=?').run(JSON.stringify({ fr: draft, en: draft }));
    db.exec(sql);
    expect(contact()).toEqual({ fr: draft, en: draft });
  });
});

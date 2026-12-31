import { prepareLocalProfile, previewProfile } from '../../scripts/sites/localProfile.mjs';

if (!process.env.CADRORA_E2E_STATE) throw new Error('Missing isolated test state');
const local = await previewProfile(process.env, process.env.CADRORA_E2E_BUILD === 'true');
await prepareLocalProfile(local, async (db, statements) => {
  // The portfolio document resolves in D1 before browser API interception.
  // Keep its initial metadata consistent with the public-website fixture.
  if ((process.env.CADRORA_SITE || 'cadrora') === 'cadrora') await db.batch(statements(`
  INSERT INTO portfolio_collections
    (id,slug,category_id,copy_json,sort_order,published,cover_photo_id,created_at,updated_at)
  VALUES ('collection-1','mariages','wedding',
    '{"fr":{"title":"Mariages","description":"Une histoire en images."},"en":{"title":"Weddings","description":"A story in images."}}',
    0,1,'portfolio-1',CURRENT_TIMESTAMP,CURRENT_TIMESTAMP)
  ON CONFLICT(id) DO UPDATE SET slug=excluded.slug,copy_json=excluded.copy_json,
    published=excluded.published,cover_photo_id=excluded.cover_photo_id;
  INSERT INTO portfolio_photos (id,collection_id,alt_json,sort_order,state,created_at,updated_at)
  VALUES ('portfolio-1','collection-1','{"fr":"Un couple souriant","en":"A smiling couple"}',0,'published',CURRENT_TIMESTAMP,CURRENT_TIMESTAMP)
  ON CONFLICT(id) DO UPDATE SET state=excluded.state;
  `));
});

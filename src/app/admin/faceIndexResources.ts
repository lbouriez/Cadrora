export const faceIndexResources = {
  en: {
    shorterWindow: 'Gallery access ends on {{deadline}}. The portrait index keeps its original expiry of {{expiry}}. To index more photos, choose “{{purge}}”. Wait for cleanup to finish, then enable face search again and reindex the gallery.',
    closedWindow: 'Gallery access ended on {{deadline}}. The portrait index keeps its original expiry of {{expiry}}. Choose “{{purge}}” to request earlier removal. Reindexing requires a future gallery deadline or unlimited access.',
  },
  fr: {
    shorterWindow: 'L’accès à la galerie prend fin le {{deadline}}. L’index conserve son échéance du {{expiry}}. Pour indexer de nouvelles photos, choisissez « {{purge}} ». Attendez la fin du nettoyage, puis réactivez la recherche par portrait et relancez l’indexation de la galerie.',
    closedWindow: 'L’accès à la galerie a pris fin le {{deadline}}. L’index conserve son échéance du {{expiry}}. Choisissez « {{purge}} » pour demander sa suppression anticipée. Pour réindexer la galerie, fixez une date de fin future ou retirez la limite de durée.',
  },
} as const;

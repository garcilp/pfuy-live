// Serves /event with this event's own link preview (see share-functions/rewrite.js).
import { withSharePreview } from '../share-functions/rewrite.js';

export const onRequestGet = (context) => withSharePreview(context, 'event', 'tournament');

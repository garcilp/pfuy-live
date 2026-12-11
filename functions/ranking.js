// Serves /ranking with this ranking's own link preview (see share-functions/rewrite.js).
import { withSharePreview } from '../share-functions/rewrite.js';

export const onRequestGet = (context) => withSharePreview(context, 'ranking', 'id');

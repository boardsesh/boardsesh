import { handleGymLogoUpload } from './gym-logos';
import { handleGymPhotoDelete, handleGymPhotoUpload } from './gym-photos';
import { handleBoardSerialClaims } from './board-serial-claims';

/** The public logo and photo and the private controller evidence all handle CORS preflight. */
export function gymUploadHandler(pathname: string, method: string | undefined) {
  const upload = method === 'POST' || method === 'OPTIONS';
  if (pathname === '/api/gym-logos' && upload) {
    return handleGymLogoUpload;
  }
  if (pathname === '/api/gym-photos') {
    if (method === 'DELETE') {
      return handleGymPhotoDelete;
    }
    if (upload) {
      return handleGymPhotoUpload;
    }
  }
  if (pathname === '/api/board-serial-claims' && (upload || method === 'GET')) {
    return handleBoardSerialClaims;
  }
  return null;
}

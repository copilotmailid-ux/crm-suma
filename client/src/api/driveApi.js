import api from './axiosInstance';

export const getDrives = (params) => api.get('/drives', { params });
export const getDrive = (id) => api.get(`/drives/${id}`);
export const getDriveCandidates = (id) => api.get(`/drives/${id}/candidates`);
export const createDrive = (data) => api.post('/drives', data);
export const updateDrive = (id, data) => api.put(`/drives/${id}`, data);
export const deleteDrive = (id) => api.delete(`/drives/${id}`);
export const applyForDrive = (id, data = {}) => api.post(`/drives/${id}/apply`, data);
export const advanceRoundCandidates = (id, roundNumber, data) =>
  api.post(`/drives/${id}/rounds/${roundNumber}/advance`, data);
export const eliminateRoundCandidates = (id, roundNumber, data) =>
  api.post(`/drives/${id}/rounds/${roundNumber}/eliminate`, data);
export const updateCandidateRoundStatus = (id, roundNumber, data) =>
  api.post(`/drives/${id}/rounds/${roundNumber}/status`, data);
export const selectFinalCandidates = (id, data) =>
  api.post(`/drives/${id}/select-final`, data);
export const revertPlacedCandidates = (id, data) =>
  api.post(`/drives/${id}/revert-placed`, data);
export const addOrUpdateRound = (id, data) =>
  api.post(`/drives/${id}/rounds`, data);
export const sendCustomRoundEmail = (id, roundNumber, data) =>
  api.post(`/drives/${id}/rounds/${roundNumber}/send-email`, data);
export const resendRoundEmail = (id, roundNumber, data) =>
  api.post(`/drives/${id}/rounds/${roundNumber}/resend-email`, data);
export const resendOfferEmail = (id, data) =>
  api.post(`/drives/${id}/resend-offer-email`, data);
export const getEmailConfig = () => api.get('/drives/email-config');
export const saveEmailConfig = (data) => api.post('/drives/email-config', data);
export const uploadDriveOfferLetter = (id, data) =>
  api.post(`/drives/${id}/offer-letter`, data);
export const submitDriveWillingness = (id, data) =>
  api.post(`/drives/${id}/willingness`, data);
export const getDriveWillingness = (id, params) =>
  api.get(`/drives/${id}/willingness`, { params });

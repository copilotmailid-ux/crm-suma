import api from './axiosInstance';

export const getDpcs = (params) => api.get('/dpc', { params });
export const createDpc = (data) => api.post('/dpc', data);
export const updateDpc = (id, data) => api.put(`/dpc/${id}`, data);
export const deleteDpc = (id) => api.delete(`/dpc/${id}`);

import axios from "axios";
import { useAuthStore } from "../store/authStore";

const api = axios.create({ baseURL: "/api", timeout: 30000 });

api.interceptors.request.use((config) => {
  const { token } = useAuthStore.getState();
  if (token) config.headers.Authorization = `Bearer ${token}`;
  return config;
});

api.interceptors.response.use(undefined, (err) => {
  // An expired session signs out; the route guard then shows the login page
  if (err.response?.status === 401 && useAuthStore.getState().token) useAuthStore.getState().logout();
  return Promise.reject(err);
});

export const errorMessage = (err, fallback = "Something went wrong") =>
  err.response?.data?.error || (err.response ? fallback : "Cannot reach the server");

export default api;

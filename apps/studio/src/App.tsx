import { BrowserRouter, Navigate, Outlet, Route, Routes } from "react-router-dom";
import { useToken } from "./lib/token";
import { LoginPage } from "./pages/LoginPage";
import { MePage } from "./pages/MePage";
import { RegisterPage } from "./pages/RegisterPage";

function RequireAuth() {
  const token = useToken();
  return token ? <Outlet /> : <Navigate to="/login" replace />;
}

export function App() {
  return (
    <BrowserRouter>
      <Routes>
        <Route path="/login" element={<LoginPage />} />
        <Route path="/register" element={<RegisterPage />} />
        <Route element={<RequireAuth />}>
          <Route path="/" element={<MePage />} />
        </Route>
        <Route path="*" element={<Navigate to="/" replace />} />
      </Routes>
    </BrowserRouter>
  );
}

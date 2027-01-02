import { BrowserRouter, Navigate, Route, Routes } from "react-router-dom";
import { Toast } from "@heroui/react";
import { SettingsProvider } from "./lib/settings";
import { ThemeProvider } from "./lib/theme";
import { BoardPage } from "./pages/BoardPage";
import { SessionsHomePage } from "./pages/SessionsHomePage";

export function App() {
  return (
    <ThemeProvider>
      <SettingsProvider>
        <Toast.Provider placement="top end" maxVisibleToasts={2} />
        <BrowserRouter>
          <Routes>
            <Route path="/" element={<SessionsHomePage />} />
            <Route path="/board/:boardId" element={<BoardPage />} />
            <Route path="*" element={<Navigate to="/" replace />} />
          </Routes>
        </BrowserRouter>
      </SettingsProvider>
    </ThemeProvider>
  );
}

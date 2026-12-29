import { BrowserRouter, Navigate, Route, Routes } from "react-router-dom";
import { Spinner, Toast } from "@heroui/react";
import { useLoadedPlugins } from "@/lib/plugin-runtime";
import { SettingsProvider, useStudioSettings } from "@/lib/settings";
import { ThemeProvider } from "@/lib/theme";
import { BoardPage } from "@/pages/BoardPage";
import { SessionsHomePage } from "@/pages/SessionsHomePage";

function AppRoutes() {
  const { plugins, loaded } = useStudioSettings();
  const { routes: pluginRoutes, loading: pluginsLoading } = useLoadedPlugins(plugins);
  const ready = loaded && !pluginsLoading;

  return (
    <Routes>
      {/* Core Open Board routes */}
      <Route path="/" element={<SessionsHomePage />} />
      <Route path="/board/:boardId" element={<BoardPage />} />

      {/* Dynamically loaded external plugin routes */}
      {pluginRoutes.map((route) => {
        const PageComponent = route.element;
        return (
          <Route
            key={`${route.pluginId}:${route.path}`}
            path={route.path}
            element={<PageComponent />}
          />
        );
      })}

      <Route
        path="*"
        element={
          ready ? (
            <Navigate to="/" replace />
          ) : (
            <div className="min-h-dvh flex items-center justify-center bg-background">
              <Spinner size="md" color="accent" aria-label="加载工作台配置" />
            </div>
          )
        }
      />
    </Routes>
  );
}

export function App() {
  return (
    <ThemeProvider>
      <SettingsProvider>
        <Toast.Provider placement="top" />
        <BrowserRouter>
          <AppRoutes />
        </BrowserRouter>
      </SettingsProvider>
    </ThemeProvider>
  );
}

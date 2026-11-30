import { Alert, Badge, Code, Loader, Paper, Stack, Table, Text, Title } from "@wess/atlas/ui/components";
import { LayoutDashboard } from "lucide-react";
import { useEffect, useState } from "react";
import type { ServiceState, ServiceStatus } from "../feature.ts";
import { api } from "./api.ts";
import type { Page } from "./page.ts";

const tone: Record<ServiceState, "success" | "neutral" | "accent"> = { live: "success", local: "neutral", off: "accent" };
const word: Record<ServiceState, string> = { live: "Live", local: "Built in", off: "Not set up" };

const Overview = () => {
  const [services, setServices] = useState<ServiceStatus[] | null>(null);
  const [error, setError] = useState("");

  useEffect(() => {
    api<{ services: ServiceStatus[] }>("/api/status")
      .then((body) => setServices(body.services))
      .catch((failure: Error) => setError(failure.message));
  }, []);

  const off = services?.filter((service) => service.state === "off").length ?? 0;

  return (
    <Stack gap="lg">
      <div>
        <Title order={1}>Overview</Title>
        <Text c="dimmed" mt="xs">
          Every Atlas module, running in one app. Built-in stand-ins (SQLite, memory, the console) keep everything
          working with no accounts; each row says what to set to use the real service.
        </Text>
      </div>
      {error && <Alert color="danger">{error}</Alert>}
      {!services && !error && <Loader />}
      {services && off > 0 && (
        <Alert color="accent">
          {off} {off === 1 ? "module needs" : "modules need"} setup. Their screens still open and say what's missing; add
          the variables to <Code>.env</Code> and restart.
        </Alert>
      )}
      {services && (
        <Paper withBorder>
          <Table>
            <thead>
              <tr>
                <th>Module</th>
                <th>State</th>
                <th>Running</th>
              </tr>
            </thead>
            <tbody>
              {services.map((service) => (
                <tr key={`${service.module}:${service.detail}`}>
                  <td>
                    <Code>@wess/atlas/{service.module}</Code>
                  </td>
                  <td>
                    <Badge color={tone[service.state]} variant="light">
                      {word[service.state]}
                    </Badge>
                  </td>
                  <td>{service.detail}</td>
                </tr>
              ))}
            </tbody>
          </Table>
        </Paper>
      )}
    </Stack>
  );
};

export const overview: Page = { path: "/", label: "Overview", group: "Overview", icon: LayoutDashboard, component: Overview };

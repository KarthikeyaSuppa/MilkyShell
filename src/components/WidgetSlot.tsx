import { FC, ReactNode } from "react";

export interface WidgetSlotDefinition {
  id: string;
  name: string;
  icon: ReactNode;
  component: FC;
}

export type WidgetRegistry = Record<string, WidgetSlotDefinition>;

interface WidgetSlotProps {
  slotId: string;
  registry: WidgetRegistry;
  fallback?: ReactNode;
}

export function WidgetSlot({ slotId, registry, fallback }: WidgetSlotProps) {
  const entry = registry[slotId];
  if (!entry) {
    return <>{fallback ?? null}</>;
  }
  const WidgetComponent = entry.component;
  return <WidgetComponent />;
}

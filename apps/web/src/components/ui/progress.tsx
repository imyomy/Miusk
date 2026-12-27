"use client";

import { Progress as ProgressPrimitive } from "@base-ui/react/progress";
import * as React from "react";
import { cn } from "@/lib/utils";

export type ProgressSize = "sm" | "default" | "lg";
export type ProgressVariant = "default" | "success" | "warning" | "destructive";

const ProgressContext = React.createContext<{
  size: ProgressSize;
  variant: ProgressVariant;
}>({
  size: "default",
  variant: "default",
});

const TRACK_SIZE_CLASSES: Record<ProgressSize, string> = {
  sm: "h-1.5",
  default: "h-2",
  lg: "h-3",
};

const TRACK_VARIANT_CLASSES: Record<ProgressVariant, string> = {
  default: "bg-primary/18",
  success: "bg-success/18",
  warning: "bg-warning/18",
  destructive: "bg-destructive/18",
};

const INDICATOR_VARIANT_CLASSES: Record<ProgressVariant, string> = {
  default: "bg-primary",
  success: "bg-success-foreground",
  warning: "bg-warning-foreground",
  destructive: "bg-destructive-foreground",
};

export interface ProgressProps extends ProgressPrimitive.Root.Props {
  size?: ProgressSize;
  variant?: ProgressVariant;
}

export function Progress({
  className,
  children,
  size = "default",
  variant = "default",
  ...props
}: ProgressProps): React.ReactElement {
  const contextValue = React.useMemo(
    () => ({ size, variant }),
    [size, variant],
  );

  return (
    <ProgressContext.Provider value={contextValue}>
      <ProgressPrimitive.Root
        className={cn("flex w-full flex-col gap-2", className)}
        data-size={size}
        data-slot="progress"
        data-variant={variant}
        {...props}
      >
        {children ? (
          children
        ) : (
          <ProgressTrack>
            <ProgressIndicator />
          </ProgressTrack>
        )}
      </ProgressPrimitive.Root>
    </ProgressContext.Provider>
  );
}

export function ProgressLabel({
  className,
  ...props
}: ProgressPrimitive.Label.Props): React.ReactElement {
  return (
    <ProgressPrimitive.Label
      className={cn("font-medium text-foreground text-sm", className)}
      data-slot="progress-label"
      {...props}
    />
  );
}

export interface ProgressTrackProps extends ProgressPrimitive.Track.Props {
  size?: ProgressSize;
  variant?: ProgressVariant;
}

export function ProgressTrack({
  className,
  children,
  size: sizeProp,
  variant: variantProp,
  ...props
}: ProgressTrackProps): React.ReactElement {
  const context = React.useContext(ProgressContext);
  const size = sizeProp ?? context.size;
  const variant = variantProp ?? context.variant;

  return (
    <ProgressPrimitive.Track
      className={cn(
        "group/track relative flex w-full overflow-hidden rounded-full",
        TRACK_SIZE_CLASSES[size],
        TRACK_VARIANT_CLASSES[variant],
        className,
      )}
      data-size={size}
      data-slot="progress-track"
      data-variant={variant}
      {...props}
    >
      <ProgressContext.Provider value={{ size, variant }}>
        {children}
      </ProgressContext.Provider>
      {size !== "sm" && (
        <span aria-hidden="true" className="@container/end flex flex-1 items-center justify-end group-data-indeterminate/track:hidden">
          <span className={cn(
            "hidden size-1 rounded-full @min-[12px]/end:block",
            size === "lg" ? "me-1" : "me-0.5",
            INDICATOR_VARIANT_CLASSES[variant],
          )} />
        </span>
      )}
    </ProgressPrimitive.Track>
  );
}

export interface ProgressIndicatorProps
  extends ProgressPrimitive.Indicator.Props {
  variant?: ProgressVariant;
}

export function ProgressIndicator({
  className,
  variant: variantProp,
  ...props
}: ProgressIndicatorProps): React.ReactElement {
  const context = React.useContext(ProgressContext);
  const variant = variantProp ?? context.variant;

  return (
    <ProgressPrimitive.Indicator
      className={cn(
        "shrink-0 rounded-full data-indeterminate:absolute data-indeterminate:inset-y-0 transition-[width] duration-250 ease-out motion-reduce:transition-none data-indeterminate:animate-progress-indeterminate motion-reduce:data-indeterminate:inset-x-0 motion-reduce:data-indeterminate:[mask-image:repeating-linear-gradient(115deg,black_0_6px,transparent_6px_10px)] motion-reduce:data-indeterminate:animate-none",
        INDICATOR_VARIANT_CLASSES[variant],
        className,
      )}
      data-slot="progress-indicator"
      data-variant={variant}
      {...props}
    />
  );
}

export function ProgressValue({
  className,
  ...props
}: ProgressPrimitive.Value.Props): React.ReactElement {
  return (
    <ProgressPrimitive.Value
      className={cn(
        "font-medium text-muted-foreground text-xs tabular-nums",
        className,
      )}
      data-slot="progress-value"
      {...props}
    />
  );
}

export { ProgressPrimitive };

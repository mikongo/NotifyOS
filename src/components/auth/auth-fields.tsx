"use client";

import { Eye, EyeOff } from "@/components/icons";
import { useId, useState, type ButtonHTMLAttributes, type InputHTMLAttributes } from "react";
import { cn } from "@/lib/utils";

/**
 * A field whose label sits inside it, and moves to the top once it is selected or filled, so it stays readable. Autofilled
 * values count as filled. Password fields get a show or hide button.
 */
export function AuthField({ label, type = "text", ...props }: { label: string } & InputHTMLAttributes<HTMLInputElement>) {
  const id = useId();
  const [shown, setShown] = useState(false);
  const password = type === "password";
  return (
    <div className="relative">
      <input
        {...props}
        id={id}
        type={password && shown ? "text" : type}
        // A blank placeholder lets the styles tell an empty field from a filled one.
        placeholder=" "
        className={cn("peer h-[58px] w-full rounded-auth-control border border-auth-field-border bg-auth-field px-4 pt-4 text-base focus:border-ring focus:ring-2 focus:ring-ring focus:outline-none", password && "pr-14")}
      />
      <label htmlFor={id} className="pointer-events-none absolute top-1/2 left-4 -translate-y-1/2 text-base text-muted-foreground transition-all peer-autofill:top-3.5 peer-autofill:text-xs peer-focus:top-3.5 peer-focus:text-xs peer-[:not(:placeholder-shown)]:top-3.5 peer-[:not(:placeholder-shown)]:text-xs motion-reduce:transition-none">
        {label}
      </label>
      {password && (
        <button type="button" onClick={() => setShown(!shown)} aria-label={shown ? "Hide password" : "Show password"} aria-controls={id} className="absolute top-1/2 right-2 flex size-11 -translate-y-1/2 items-center justify-center rounded-md text-muted-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none">
          {shown ? <EyeOff className="size-5" /> : <Eye className="size-5" />}
        </button>
      )}
    </div>
  );
}

export function AuthButton({ variant = "primary", className, ...props }: ButtonHTMLAttributes<HTMLButtonElement> & { variant?: "primary" | "plain" }) {
  return (
    <button
      type="button"
      {...props}
      className={cn("h-14 w-full rounded-auth-control text-base font-medium focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:outline-none disabled:opacity-60", variant === "primary" ? "bg-primary text-primary-foreground hover:bg-primary/90" : "border bg-card hover:bg-muted", className)}
    />
  );
}

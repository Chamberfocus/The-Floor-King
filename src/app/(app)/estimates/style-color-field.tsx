"use client";

import { useEffect, useId, useState } from "react";
import { Input } from "@/components/ui/input";
import { listProductColorways } from "@/app/(app)/catalog/actions";
import { uniqueColorLabels } from "@/lib/style-color";

/**
 * Color of this job on a catalog style. Does not create a second product.
 * Suggestions are colors already quoted on this same style.
 */
export function StyleColorField({
  productId,
  value,
  onChange,
  extra = [],
  placeholder = "e.g. Seagull",
}: {
  productId?: string | null;
  value: string;
  onChange: (color: string) => void;
  extra?: string[];
  placeholder?: string;
}) {
  const listId = useId();
  const extraKey = extra.join("|");
  const [known, setKnown] = useState<string[]>(extra);
  useEffect(() => {
    const extras = extraKey ? extraKey.split("|") : [];
    const id = (productId ?? "").trim();
    if (!id) {
      setKnown(uniqueColorLabels(extras));
      return;
    }
    let cancelled = false;
    void listProductColorways(id).then((rows) => {
      if (cancelled) return;
      setKnown(uniqueColorLabels([...rows, ...extras]));
    });
    return () => {
      cancelled = true;
    };
  }, [productId, extraKey]);

  return (
    <div className="max-w-xs">
      <label className="mb-1 block text-xs text-muted-foreground">
        Color of this job
      </label>
      <Input
        value={value}
        onChange={(e) => onChange(e.target.value)}
        placeholder={placeholder}
        list={listId}
        autoComplete="off"
        className="h-11 text-base sm:h-9 sm:text-sm"
      />
      <datalist id={listId}>
        {known.map((c) => (
          <option key={c} value={c} />
        ))}
      </datalist>
      <p className="mt-1 text-[11px] text-muted-foreground">
        Stays on this style in the price book. Search and sales track the color from here.
      </p>
    </div>
  );
}

import React from 'react';
import { AlertCircle, AlertTriangle, Loader2 } from 'lucide-react';

export default function MetricValidationSection({ errors, warnings, validating }) {
  if (validating) {
    return (
      <div className="flex items-center gap-1.5 text-[11px] text-gray-400 py-1">
        <Loader2 size={12} className="animate-spin" />
        Validating…
      </div>
    );
  }

  if (!errors?.length && !warnings?.length) return null;

  return (
    <div className="flex flex-col gap-1 py-1">
      {errors.map((err, i) => (
        <div key={`e-${i}`} className="flex items-start gap-1.5 text-[11px] text-red-600">
          <AlertCircle size={12} className="mt-0.5 flex-shrink-0" />
          <span>{err.message}</span>
        </div>
      ))}
      {warnings.map((warn, i) => (
        <div key={`w-${i}`} className="flex items-start gap-1.5 text-[11px] text-amber-600">
          <AlertTriangle size={12} className="mt-0.5 flex-shrink-0" />
          <span>{warn.message}</span>
        </div>
      ))}
    </div>
  );
}

import React, { useState } from 'react';
import {
  DropdownMenu,
  DropdownMenuTrigger,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
} from '../ui/dropdown-menu';
import { MoreHorizontal, GripVertical, ChevronDown, ChevronRight } from 'lucide-react';
import { SourceBadge, StatusDot } from './MetricBadges';
import { FORMAT_OPTIONS, FORMAT_LABELS } from './metricTypes';

export default function MetricCardHeader({
  metric,
  status,
  collapsed,
  onToggleCollapse,
  onUpdate,
  onDelete,
  onDuplicate,
  onAccept,
  onRegenerate,
  dragHandleProps,
  isRegenerating,
}) {
  const [menuOpen, setMenuOpen] = useState(false);
  const isPending = metric.source === 'ai' && !metric.accepted;

  return (
    <div className="flex items-center gap-2">
      <button
        type="button"
        className="cursor-grab text-gray-300 hover:text-gray-500 p-0.5"
        {...dragHandleProps}
        title="Drag to reorder"
      >
        <GripVertical size={14} />
      </button>

      <button
        type="button"
        onClick={onToggleCollapse}
        className="text-gray-400 hover:text-gray-600 p-0.5"
      >
        {collapsed ? <ChevronRight size={14} /> : <ChevronDown size={14} />}
      </button>

      <StatusDot status={status} />

      <input
        value={metric.name}
        onChange={(e) => onUpdate({ name: e.target.value })}
        placeholder="Metric name"
        className="flex-1 text-sm font-semibold text-gray-900 bg-transparent border-none outline-none min-w-0"
      />

      {isPending && (
        <span className="text-[10px] font-semibold text-indigo-600 bg-indigo-50 px-2 py-0.5 rounded-full">
          Pending
        </span>
      )}

      <SourceBadge source={metric.source} />

      <select
        value={metric.format}
        onChange={(e) => onUpdate({ format: e.target.value })}
        className="text-[11px] border border-gray-200 rounded-md px-1.5 py-0.5 bg-gray-50 text-gray-700"
      >
        {FORMAT_OPTIONS.map((f) => (
          <option key={f} value={f}>{FORMAT_LABELS[f]}</option>
        ))}
      </select>

      <DropdownMenu>
        <DropdownMenuTrigger
          className="h-7 w-7 p-0 text-gray-400 hover:text-gray-600 hover:bg-gray-100 rounded-md"
          onClick={() => setMenuOpen((v) => !v)}
        >
          <MoreHorizontal size={14} />
        </DropdownMenuTrigger>
        <DropdownMenuContent isOpen={menuOpen} onClose={() => setMenuOpen(false)}>
          {isPending && (
            <>
              <DropdownMenuItem onClick={() => { onAccept(); setMenuOpen(false); }}>
                Accept
              </DropdownMenuItem>
              <DropdownMenuItem
                disabled={isRegenerating}
                onClick={() => { onRegenerate(); setMenuOpen(false); }}
              >
                {isRegenerating ? 'Regenerating…' : 'Regenerate'}
              </DropdownMenuItem>
              <DropdownMenuSeparator />
            </>
          )}
          <DropdownMenuItem onClick={() => { onDuplicate(); setMenuOpen(false); }}>
            Duplicate
          </DropdownMenuItem>
          <DropdownMenuItem
            onClick={() => { onDelete(); setMenuOpen(false); }}
            className="text-red-600 hover:text-red-700"
          >
            Delete
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
    </div>
  );
}

import React from 'react';
import { Badge } from '../ui/badge';

export function SourceBadge({ source }) {
  return (
    <Badge
      variant="outline"
      className="text-[10px] font-semibold px-1.5 py-0"
      style={{
        background: source === 'user' ? '#EFF6FF' : '#F3F4F6',
        color: source === 'user' ? '#2563EB' : '#6B7280',
        borderColor: source === 'user' ? '#BFDBFE' : '#E5E7EB',
      }}
    >
      {source === 'user' ? 'Custom' : 'AI'}
    </Badge>
  );
}

export function StatusDot({ status }) {
  const colors = {
    draft: '#9CA3AF',
    valid: '#10B981',
    warning: '#F59E0B',
    error: '#EF4444',
  };
  return (
    <span
      title={status}
      style={{
        width: 8,
        height: 8,
        borderRadius: '50%',
        background: colors[status] || colors.draft,
        flexShrink: 0,
        display: 'inline-block',
      }}
    />
  );
}

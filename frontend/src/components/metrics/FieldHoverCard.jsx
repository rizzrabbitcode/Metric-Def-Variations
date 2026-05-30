import React from 'react';

export default function FieldHoverCard({ name, type, description, sourceTable }) {
  return (
    <div
      className="absolute left-full top-0 ml-2 z-50 w-52 p-2.5 rounded-lg border border-gray-200 bg-white shadow-lg text-[11px]"
      style={{ pointerEvents: 'none' }}
    >
      <p className="font-semibold text-gray-900 mb-1">{name}</p>
      {type && (
        <p className="text-gray-500 mb-1">
          <span className="font-medium">Type:</span> {type}
        </p>
      )}
      {description && (
        <p className="text-gray-600 mb-1 line-clamp-3">{description}</p>
      )}
      {sourceTable && (
        <p className="text-gray-400">
          <span className="font-medium">Source:</span> {sourceTable}
        </p>
      )}
    </div>
  );
}

'use client';

import * as React from 'react';

export function useCursorPagination(resetKey: string) {
  const [cursorStack, setCursorStack] = React.useState<string[]>([]);

  React.useEffect(() => {
    setCursorStack([]);
  }, [resetKey]);

  const currentCursor =
    cursorStack.length > 0 ? cursorStack[cursorStack.length - 1] : undefined;

  const goNext = React.useCallback((nextCursor: string | null | undefined) => {
    if (!nextCursor) {
      return;
    }
    setCursorStack((prev) => [...prev, nextCursor]);
  }, []);

  const goPrev = React.useCallback(() => {
    setCursorStack((prev) => prev.slice(0, -1));
  }, []);

  const reset = React.useCallback(() => {
    setCursorStack([]);
  }, []);

  return {
    cursorStack,
    currentCursor,
    hasPrev: cursorStack.length > 0,
    pageNumber: cursorStack.length + 1,
    goNext,
    goPrev,
    reset,
  };
}

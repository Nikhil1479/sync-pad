import { useRef, useCallback, useEffect } from 'react';
import { useAppDispatch, useAppSelector } from './useRedux';
import { setCode } from '../store/slices/editorSlice';
import {
  setConnected,
  setConnecting,
  setUserCount,
  setError,
} from '../store/slices/roomSlice';
import { createWebSocketConnection } from '../services/api';
import {
  applyTextOperation,
  createTextOperation,
  TextOperation,
  transformTextOperations,
} from '../services/textOperation';

interface WebSocketMessage {
  type: string;
  code?: string;
  revision?: number;
  operation?: TextOperation;
  clientOpId?: string;
  users?: number;
  userId?: string;
  cursorPosition?: number;
  message?: string;
}

export const useWebSocket = (roomId: string | null) => {
  const dispatch = useAppDispatch();
  const wsRef = useRef<WebSocket | null>(null);
  const reconnectTimeoutRef = useRef<NodeJS.Timeout | null>(null);
  const isConnected = useAppSelector((state) => state.room.isConnected);
  const displayCodeRef = useRef('');
  const confirmedCodeRef = useRef('');
  const revisionRef = useRef(0);
  const localOperationsRef = useRef<TextOperation[]>([]);
  const pendingOpIdRef = useRef<string | null>(null);
  const clientSequenceRef = useRef(0);
  const initializedRef = useRef(false);
  const initializedOnceRef = useRef(false);
  const initialCodeRef = useRef('');
  const shouldReconnectRef = useRef(false);
  const activeRoomIdRef = useRef<string | null>(null);

  const flushPendingOperation = useCallback(() => {
    const ws = wsRef.current;
    const operation = localOperationsRef.current[0];
    if (
      !initializedRef.current ||
      pendingOpIdRef.current ||
      !operation ||
      ws?.readyState !== WebSocket.OPEN
    ) {
      return;
    }

    clientSequenceRef.current += 1;
    const clientOpId = `${Date.now()}-${clientSequenceRef.current}`;
    pendingOpIdRef.current = clientOpId;
    ws.send(JSON.stringify({
      type: 'code_update',
      operation,
      baseVersion: revisionRef.current,
      clientOpId,
    }));
  }, []);

  const connect = useCallback((initialCode?: string) => {
    if (!roomId) {
      return;
    }

    if (activeRoomIdRef.current !== roomId) {
      activeRoomIdRef.current = roomId;
      displayCodeRef.current = initialCode || '';
      confirmedCodeRef.current = initialCode || '';
      revisionRef.current = 0;
      localOperationsRef.current = [];
      pendingOpIdRef.current = null;
      initializedRef.current = false;
      initializedOnceRef.current = false;
    }

    if (
      wsRef.current?.readyState === WebSocket.OPEN ||
      wsRef.current?.readyState === WebSocket.CONNECTING
    ) {
      return;
    }

    if (initialCode !== undefined && !initializedOnceRef.current) {
      initialCodeRef.current = initialCode;
      displayCodeRef.current = initialCode;
      confirmedCodeRef.current = initialCode;
    }

    shouldReconnectRef.current = true;
    dispatch(setConnecting(true));

    try {
      const ws = createWebSocketConnection(roomId);
      wsRef.current = ws;

      ws.onopen = () => {
        dispatch(setConnected(true));
        dispatch(setUserCount(1));
      };

      ws.onmessage = (event) => {
        try {
          const message: WebSocketMessage = JSON.parse(event.data);

          if (message.type === 'init' || message.type === 'resync') {
            if (message.code === undefined || message.revision === undefined) {
              throw new Error('Server sent an incomplete room snapshot');
            }

            const localCode = displayCodeRef.current;
            const hasLocalEdits = localOperationsRef.current.length > 0;
            const canKeepInitialOperations =
              message.type === 'init' &&
              !initializedOnceRef.current &&
              hasLocalEdits &&
              message.code === initialCodeRef.current;

            confirmedCodeRef.current = message.code;
            revisionRef.current = message.revision;
            pendingOpIdRef.current = null;
            initializedRef.current = true;
            if (message.users !== undefined) {
              dispatch(setUserCount(message.users));
            }

            if (!canKeepInitialOperations && hasLocalEdits) {
              const operation = createTextOperation(message.code, localCode);
              localOperationsRef.current = operation.length ? [operation] : [];
            } else if (!canKeepInitialOperations) {
              localOperationsRef.current = [];
            }

            if (localOperationsRef.current.length === 0) {
              displayCodeRef.current = message.code;
              dispatch(setCode(message.code));
            } else {
              dispatch(setCode(localCode));
            }

            initializedOnceRef.current = true;
            flushPendingOperation();
            return;
          }

          if (message.type === 'code_update') {
            if (
              message.code === undefined ||
              message.operation === undefined ||
              message.revision === undefined
            ) {
              throw new Error('Server sent an incomplete text operation');
            }

            if (message.revision !== revisionRef.current + 1) {
              confirmedCodeRef.current = message.code;
              revisionRef.current = message.revision;
              const hasLocalEdits = localOperationsRef.current.length > 0;
              pendingOpIdRef.current = null;
              if (hasLocalEdits) {
                const operation = createTextOperation(
                  message.code,
                  displayCodeRef.current
                );
                localOperationsRef.current = operation.length ? [operation] : [];
              } else {
                localOperationsRef.current = [];
              }
              if (!localOperationsRef.current.length) {
                displayCodeRef.current = message.code;
                dispatch(setCode(message.code));
              }
              flushPendingOperation();
              return;
            }

            const isOwnAcknowledgement =
              message.clientOpId !== undefined &&
              message.clientOpId === pendingOpIdRef.current;

            if (isOwnAcknowledgement) {
              localOperationsRef.current.shift();
              pendingOpIdRef.current = null;
              confirmedCodeRef.current = message.code;
              revisionRef.current = message.revision;
              if (displayCodeRef.current === message.code) {
                dispatch(setCode(message.code));
              }
              flushPendingOperation();
              return;
            }

            let displayOperation = message.operation;
            const transformedLocalOperations: TextOperation[] = [];
            for (const localOperation of localOperationsRef.current) {
              const [localAfterRemote, remoteAfterLocal] =
                transformTextOperations(localOperation, displayOperation);
              transformedLocalOperations.push(localAfterRemote);
              displayOperation = remoteAfterLocal;
            }

            localOperationsRef.current = transformedLocalOperations;
            const newDisplayCode = applyTextOperation(
              displayOperation,
              displayCodeRef.current
            );
            displayCodeRef.current = newDisplayCode;
            confirmedCodeRef.current = message.code;
            revisionRef.current = message.revision;
            dispatch(setCode(newDisplayCode));
            flushPendingOperation();
            return;
          }

          if (message.type === 'user_joined' || message.type === 'user_left') {
            if (message.users !== undefined) {
              dispatch(setUserCount(message.users));
            }
            return;
          }

          if (message.type === 'pong') {
            return;
          }

          if (message.type === 'error') {
            dispatch(setError(message.message || 'WebSocket request failed'));
            return;
          }

          console.log('Unknown message type:', message.type);
        } catch (error) {
          console.error('Error handling WebSocket message:', error);
          dispatch(setError('Failed to synchronize editor changes'));
        }
      };

      ws.onclose = () => {
        if (wsRef.current !== ws) {
          return;
        }

        dispatch(setConnected(false));
        initializedRef.current = false;
        pendingOpIdRef.current = null;

        if (shouldReconnectRef.current) {
          reconnectTimeoutRef.current = setTimeout(() => {
            if (roomId && shouldReconnectRef.current) {
              connect();
            }
          }, 3000);
        }
      };

      ws.onerror = (error) => {
        console.error('WebSocket error:', error);
        dispatch(setError('Connection error'));
      };
    } catch (error) {
      console.error('Failed to create WebSocket:', error);
      dispatch(setError('Failed to connect'));
    }
  }, [roomId, dispatch, flushPendingOperation]);

  const disconnect = useCallback(() => {
    shouldReconnectRef.current = false;
    initializedRef.current = false;

    if (reconnectTimeoutRef.current) {
      clearTimeout(reconnectTimeoutRef.current);
      reconnectTimeoutRef.current = null;
    }

    if (wsRef.current) {
      wsRef.current.close();
      wsRef.current = null;
    }

    dispatch(setConnected(false));
  }, [dispatch]);

  const sendCodeUpdate = useCallback((code: string) => {
    const operation = createTextOperation(displayCodeRef.current, code);
    displayCodeRef.current = code;
    if (!operation.length) {
      return;
    }

    localOperationsRef.current.push(operation);
    flushPendingOperation();
  }, [flushPendingOperation]);

  const sendCursorUpdate = useCallback((cursorPosition: number, userId: string) => {
    if (wsRef.current?.readyState === WebSocket.OPEN) {
      wsRef.current.send(
        JSON.stringify({
          type: 'cursor_update',
          cursorPosition,
          userId,
        })
      );
    }
  }, []);

  useEffect(() => {
    return () => {
      disconnect();
    };
  }, [disconnect]);

  return {
    connect,
    disconnect,
    sendCodeUpdate,
    sendCursorUpdate,
    isConnected,
  };
};

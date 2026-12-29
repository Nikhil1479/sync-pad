from fastapi import APIRouter, WebSocket, WebSocketDisconnect
import json
from app.database import async_session_maker
from app.services.connection_manager import manager
from app.services.room_service import RoomService
from app.services.text_operation import (
    TextOperation,
    apply_operation,
    normalize_operation,
    transform_operations,
)

router = APIRouter(tags=["websocket"])


async def save_room_to_db(room_id: str, code: str) -> None:
    """Save room code to database - used as callback for debounced saves."""
    async with async_session_maker() as db:
        await RoomService.update_room_code(db, room_id, code)


@router.websocket("/ws/{room_id}")
async def websocket_endpoint(websocket: WebSocket, room_id: str):
    """
    WebSocket endpoint for real-time code collaboration.

    Handles:
    - Connection establishment
    - Code updates broadcast to all room participants
    - Cursor position updates
    - Disconnection cleanup
    """
    # Get or create room and load initial state
    async with async_session_maker() as db:
        room = await RoomService.get_or_create_room(db, room_id)
        manager.set_initial_state(room_id, room.code)

    # Connect the WebSocket
    await manager.connect(websocket, room_id)

    # Notify others about new user
    await manager.broadcast_to_room(
        room_id,
        {
            "type": "user_joined",
            "users": manager.get_connection_count(room_id)
        },
        exclude=websocket
    )

    try:
        while True:
            # Receive message from client
            data = await websocket.receive_text()
            message = json.loads(data)

            if not isinstance(message, dict):
                await websocket.send_json({"type": "error", "message": "Expected a JSON object"})
                continue

            message_type = message.get("type", "code_update")

            if message_type == "code_update":
                raw_operation = message.get("operation")
                base_version = message.get("baseVersion")
                client_op_id = message.get("clientOpId")

                if (
                    not isinstance(raw_operation, list)
                    or not isinstance(client_op_id, str)
                    or type(base_version) is not int
                ):
                    await websocket.send_json({
                        "type": "resync",
                        "code": manager.get_room_state(room_id),
                        "revision": manager.get_room_revision(room_id),
                    })
                    continue

                try:
                    operation = normalize_operation(raw_operation)
                except (TypeError, ValueError):
                    await websocket.send_json({
                        "type": "resync",
                        "code": manager.get_room_state(room_id),
                        "revision": manager.get_room_revision(room_id),
                    })
                    continue

                async with manager.get_room_lock(room_id):
                    revision = manager.get_room_revision(room_id)
                    history_start = manager.get_history_start_version(room_id)
                    if (
                        base_version < history_start
                        or base_version > revision
                    ):
                        await websocket.send_json({
                            "type": "resync",
                            "code": manager.get_room_state(room_id),
                            "revision": revision,
                        })
                        continue

                    transformed: TextOperation = operation
                    history_offset = base_version - history_start
                    for committed_operation in manager.get_operation_history(room_id)[history_offset:]:
                        transformed, _ = transform_operations(
                            transformed, committed_operation
                        )

                    code = apply_operation(
                        transformed, manager.get_room_state(room_id)
                    )
                    new_revision = manager.apply_operation(
                        room_id, code, transformed
                    )
                    manager.schedule_save(room_id, save_room_to_db)

                    await manager.broadcast_to_room(
                        room_id,
                        {
                            "type": "code_update",
                            "operation": transformed,
                            "code": code,
                            "revision": new_revision,
                            "clientOpId": client_op_id,
                        },
                    )

            elif message_type == "cursor_update":
                # Broadcast cursor position to other users
                await manager.broadcast_to_room(
                    room_id,
                    {
                        "type": "cursor_update",
                        "cursorPosition": message.get("cursorPosition"),
                        "userId": message.get("userId")
                    },
                    exclude=websocket
                )

            elif message_type == "ping":
                # Keep-alive ping
                await websocket.send_json({"type": "pong"})

    except WebSocketDisconnect:
        # Force save any pending changes before disconnecting
        await manager.force_save_room(room_id, save_room_to_db)

        # Handle disconnection
        manager.disconnect(websocket, room_id)

        # Notify others about user leaving
        await manager.broadcast_to_room(
            room_id,
            {
                "type": "user_left",
                "users": manager.get_connection_count(room_id)
            }
        )

    except Exception as e:
        # Force save before cleanup on error
        await manager.force_save_room(room_id, save_room_to_db)

        # Handle other errors
        manager.disconnect(websocket, room_id)
        print(f"WebSocket error: {e}")

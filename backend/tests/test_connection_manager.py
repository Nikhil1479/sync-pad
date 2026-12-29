import unittest

from app.services.connection_manager import ConnectionManager


class FakeWebSocket:
    def __init__(self):
        self.messages = []

    async def accept(self):
        pass

    async def send_json(self, message):
        self.messages.append(message)


class ConnectionManagerTests(unittest.IsolatedAsyncioTestCase):
    async def test_initial_message_reports_current_room_user_count(self):
        manager = ConnectionManager()
        manager.set_initial_state("room", "initial code")
        first = FakeWebSocket()
        second = FakeWebSocket()

        await manager.connect(first, "room")
        await manager.connect(second, "room")

        self.assertEqual(first.messages[0]["users"], 1)
        self.assertEqual(second.messages[0]["users"], 2)

        manager.disconnect(second, "room")
        self.assertEqual(manager.get_connection_count("room"), 1)


if __name__ == "__main__":
    unittest.main()

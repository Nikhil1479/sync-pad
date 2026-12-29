import ssl
import unittest

from app.database import database_connect_args


class DatabaseConnectArgsTests(unittest.TestCase):
    def test_remote_mysql_uses_verified_tls(self):
        connect_args = database_connect_args(
            "mysql+aiomysql://user:password@db.example.test/app"
        )

        self.assertIsInstance(connect_args["ssl"], ssl.SSLContext)
        self.assertEqual(connect_args["ssl"].verify_mode, ssl.CERT_REQUIRED)
        self.assertTrue(connect_args["ssl"].check_hostname)

    def test_local_mysql_does_not_require_tls(self):
        connect_args = database_connect_args(
            "mysql+aiomysql://user:password@localhost/app"
        )

        self.assertEqual(connect_args, {})

    def test_non_mysql_database_does_not_get_mysql_tls_options(self):
        connect_args = database_connect_args("sqlite+aiosqlite:///:memory:")

        self.assertEqual(connect_args, {})


if __name__ == "__main__":
    unittest.main()

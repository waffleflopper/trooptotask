"""Protect isolation and cleanup at the process/filesystem boundary, without Docker."""

import contextlib
import io
import json
import os
from pathlib import Path
import subprocess
import sys
import tempfile
import tomllib
import unittest
from unittest.mock import patch

import database


class DatabaseIsolationTests(unittest.TestCase):
    def setUp(self):
        self.directory = tempfile.TemporaryDirectory()
        self.addCleanup(self.directory.cleanup)
        self.repository = Path(self.directory.name)
        self.source = self.repository / "supabase"
        for directory in ("migrations", "tests", "migration-tests", "templates"):
            (self.source / directory).mkdir(parents=True)
        (self.source / "config.toml").write_text('''project_id = "existing-local"
[api]
port = 56321
[db]
port = 56322
shadow_port = 56320
major_version = 17
[db.seed]
enabled = true
sql_paths = ["./private-seed.sql"]
[auth]
enable_signup = false
[edge_runtime]
inspector_port = 8283
''')
        (self.source / "migrations/20260101000000_initial.sql").write_text("SELECT 1;")
        (self.source / "private-seed.sql").write_text("DO NOT COPY")
        (self.source / ".env").write_text("SECRET=DO-NOT-COPY")
        (self.repository / 'src/lib/server').mkdir(parents=True)
        (self.repository / 'src/lib/server/database.types.ts').write_text('synthetic types\n')
        (self.source / 'current-schema.sql').write_text('CREATE SCHEMA public;\n')
        (self.repository / "package.json").write_text(json.dumps({"scripts": {
            "db:test": "supabase test db supabase/tests",
            "prepare": "unsafe-install-hook",
        }}))

    def test_project_copy_cannot_load_existing_seeds_or_environment(self):
        with tempfile.TemporaryDirectory() as directory:
            workdir = Path(directory)
            database.prepare_project(self.repository, workdir, "new-ci-only",
                                     [59001, 59002, 59003, 59004])
            config = tomllib.loads((workdir / "supabase/config.toml").read_text())
            self.assertEqual(config["project_id"], "new-ci-only")
            self.assertEqual(config["db"]["seed"], {"enabled": False, "sql_paths": []})
            self.assertEqual(config["db"]["port"], 59002)
            self.assertEqual(config["auth"]["enable_signup"], False)
            self.assertFalse((workdir / "supabase/private-seed.sql").exists())
            self.assertFalse((workdir / "supabase/.env").exists())
            package = json.loads((workdir / "package.json").read_text())
            self.assertEqual(package["scripts"], {"db:test": "supabase test db supabase/tests"})
            self.assertIn('project_id = "existing-local"',
                          (self.source / "config.toml").read_text())

    def test_provider_credentials_are_not_inherited_by_subprocess(self):
        secrets = {
            "PUBLIC_SUPABASE_URL": "https://remote.invalid", "DATABASE_URL": "secret",
            "SUPABASE_ACCESS_TOKEN": "secret", "PGPASSWORD": "secret",
            "RESEND_API_KEY": "secret", "STRIPE_SECRET_KEY": "secret",
            "E2E_USER_PASSWORD": "secret", "S3_HOST": "https://remote.invalid",
            "S3_REGION": "region", "S3_ACCESS_KEY": "secret", "S3_SECRET_KEY": "secret",
            "OPENAI_API_KEY": "secret", "ACCOUNT_SETUP_LINK_SECRET": "secret",
        }
        settings = {"PATH": os.defpath, "SUPABASE_INTERNAL_IMAGE_REGISTRY": "ghcr.io"}
        with patch.dict(os.environ, {**secrets, **settings}, clear=True), \
                contextlib.redirect_stdout(io.StringIO()):
            result = database.run(
                [sys.executable, "-c", "import json, os; print(json.dumps(dict(os.environ)))"],
                self.repository, quiet=True,
            )
        inherited = json.loads(result.stdout)
        self.assertTrue(secrets.keys().isdisjoint(inherited))
        self.assertEqual(inherited["PATH"], os.defpath)
        self.assertEqual(inherited["SUPABASE_INTERNAL_IMAGE_REGISTRY"], "ghcr.io")

    def test_remote_docker_host_or_overriding_context_prevents_startup(self):
        for environment in ({"DOCKER_HOST": "tcp://remote.invalid:2376"},
                            {"DOCKER_HOST": "unix:///var/run/docker.sock",
                             "DOCKER_CONTEXT": "remote"}, {}):
            with self.subTest(environment=environment), \
                    patch.dict(os.environ, environment, clear=True), \
                    patch.object(database, "run", return_value=subprocess.CompletedProcess(
                        [], 0, stdout="ssh://remote.invalid\n"
                    )) as process, self.assertRaises(ValueError):
                database.validate(self.repository)
            self.assertTrue(all(call.args[0][:3] == ["docker", "context", "inspect"]
                                for call in process.call_args_list))

if __name__ == "__main__":
    unittest.main()

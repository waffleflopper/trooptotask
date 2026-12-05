import importlib.util
from pathlib import Path
import unittest

spec = importlib.util.spec_from_file_location('roster_provider', Path(__file__).with_name('roster-provider.py'))
module = importlib.util.module_from_spec(spec)
spec.loader.exec_module(module)


class TargetTests(unittest.TestCase):
    def test_owned_prefix_and_rejected_targets(self):
        fixture = {'ids': {'orgA': '00000000-0000-4000-8000-000000000001'}}
        roster = '00000000-0000-4000-8000-000000000002'
        self.assertEqual(module.target(fixture, 'orgA', roster), (
            '00000000-0000-4000-8000-000000000001',
            '00000000-0000-4000-8000-000000000001/sign-in-rosters/00000000-0000-4000-8000-000000000002/'))
        for org, value in [('production', roster), ('orgA', "x';delete from public.sign_in_rosters;--"),
                           ('orgA', '../foreign')]:
            with self.assertRaises((RuntimeError, ValueError)):
                module.target(fixture, org, value)


if __name__ == '__main__':
    unittest.main()

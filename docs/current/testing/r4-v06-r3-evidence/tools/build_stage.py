import os
import shutil
import sys

repo = sys.argv[1]
dest = sys.argv[2]
sys.path.insert(0, repo)
from scripts.staging.prepare_stage import prepare_stage

with prepare_stage() as stage:
    if os.path.exists(dest):
        shutil.rmtree(dest)
    shutil.copytree(stage, dest)
    print('STAGE_COPIED', dest)

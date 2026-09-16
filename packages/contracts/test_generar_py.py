"""El gate detecta deriva real sin modificar los modelos entregados."""
import subprocess
import sys
from pathlib import Path


def test_generador_reproduce_modelos_y_detecta_edicion_manual(tmp_path):
    script = Path(__file__).parent / 'scripts/generar_py.py'
    assert script.exists(), 'Falta el generador Pydantic de contratos'
    comando = [sys.executable, str(script), '--salida', str(tmp_path)]
    generado = subprocess.run([*comando, '--write'], capture_output=True, text=True)
    assert generado.returncode == 0, generado.stderr
    comprobado = subprocess.run([*comando, '--check'], capture_output=True, text=True)
    assert comprobado.returncode == 0, comprobado.stderr
    modelo = tmp_path / 'problema_v1.py'
    modelo.write_text(modelo.read_text(encoding='utf-8') + '\n# cambio manual\n', encoding='utf-8')
    deriva = subprocess.run([*comando, '--check'], capture_output=True, text=True)
    assert deriva.returncode != 0
    assert 'problema_v1.py' in deriva.stderr
    assert '# cambio manual' in modelo.read_text(encoding='utf-8')

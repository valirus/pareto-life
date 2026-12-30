def test_patch_null_and_blank(client, auth_headers):
    h = auth_headers()
    pillar = client.post("/api/pillars", json={"name": "Salud"}, headers=h).json()
    url = f"/api/pillars/{pillar['id']}"
    assert client.patch(url, json={"name": None}, headers=h).status_code == 200
    assert client.patch(url, json={"name": "   "}, headers=h).status_code == 422

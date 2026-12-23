"""Run with Python Playwright, Chromium and two locally licensed MIDI files.
python tests/workspaces.py http://localhost:8550/ first.mid second.mid
"""
import shutil
import sys
from playwright.sync_api import sync_playwright

url, first, second = sys.argv[1:]
with sync_playwright() as api:
    browser = api.chromium.launch(executable_path=shutil.which('chromium'))
    page = browser.new_page(viewport={'width': 375, 'height': 812})
    errors = []
    page.on('pageerror', lambda error: errors.append(str(error)))
    page.goto(url, wait_until='domcontentloaded')
    page.set_default_timeout(15000)

    def visit(panel):
        page.click(f'a[href="#{panel}"]')
        assert page.evaluate('document.documentElement.scrollWidth <= innerWidth')

    for tab in ['genreMode', 'moodMode', 'normalMode']:
        page.click('#' + tab)
        assert page.get_attribute('#' + tab, 'aria-pressed') == 'true'
    visit('studio')
    for i, file in enumerate([first, second]):
        page.locator('.drop input').nth(i).set_input_files(file)
    page.wait_for_selector('#files .loaded:nth-child(2)')
    visit('lab')
    page.click('#analyzeSingle')
    page.click('#profileData button')
    page.click('#partnerRun')
    page.wait_for_selector('#partnerRows article')
    page.click('#matchTab')
    page.click('#matchRun')
    page.wait_for_selector('#matchResults article')
    visit('studio')
    for panel, action, result, save in [
        ('rewritePanel', 'rewritePlay', 'clipLanes', 'rewriteSave'),
        ('songPanel', 'generateSong', 'songLanes', 'songMidi')
    ]:
        visit(panel)
        page.click('#' + action)
        page.wait_for_selector('#' + result + ' canvas')
        page.click('#stopAll')
        with page.expect_download() as capture:
            page.click('#' + save)
        assert capture.value.path().read_bytes().startswith(b'MThd')
        assert page.evaluate('document.documentElement.scrollWidth <= innerWidth')
        assert page.is_visible('#autoPanel')
    page.set_viewport_size({'width': 1280, 'height': 850})
    page.click('#toProjects')
    page.fill('#projectTitle', 'Workspace test')
    page.click('#projectSave')
    page.wait_for_selector('.projectRow')
    page.reload(wait_until='domcontentloaded')
    page.click('[data-view=projects]')
    page.locator('.projectRow button').first.click()
    page.wait_for_selector('#songLanes canvas')
    visit('rewritePanel')
    page.wait_for_selector('#clipLanes canvas')
    assert not errors, errors
    print('Workspace navigation, MIDI analysis, exports and restore passed')
    browser.close()

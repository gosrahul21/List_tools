document.addEventListener('DOMContentLoaded', () => {
    const startBtn = document.getElementById('startBtn');
    const stopBtn = document.getElementById('stopBtn');
    const keywordInput = document.getElementById('keywordInput');
    const statusIndicator = document.getElementById('statusIndicator');
    const statusText = document.getElementById('statusText');
    const resultsTableBody = document.querySelector('#resultsTable tbody');
    const exportBtn = document.getElementById('exportBtn');

    let scrapedData = [];

    // Check initial state
    chrome.storage.local.get(['isScraping', 'scrapedData'], (result) => {
        if (result.isScraping) {
            setScrapingState(true);
        }
        if (result.scrapedData && result.scrapedData.length > 0) {
            scrapedData = result.scrapedData;
            renderTable(scrapedData);
        } else {
            renderEmptyState();
        }
    });

    // Start Scraping
    startBtn.addEventListener('click', () => {
        const keyword = keywordInput.value.trim();
        if (!keyword) {
            alert('Please enter a filter keyword');
            return;
        }

        setScrapingState(true);
        scrapedData = [];
        renderTable(scrapedData); // Clear UI immediately
        chrome.runtime.sendMessage({ action: 'START_SCRAPING', keyword: keyword });
    });

    // Stop Scraping
    stopBtn.addEventListener('click', () => {
        chrome.runtime.sendMessage({ action: 'STOP_SCRAPING' });
        setScrapingState(false);
    });

    // Export to CSV
    exportBtn.addEventListener('click', () => {
        if (scrapedData.length === 0) {
            alert('No data to export');
            return;
        }
        exportToCSV(scrapedData);
    });

    // Listen for updates from background script
    chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
        if (message.action === 'DATA_UPDATED') {
            scrapedData = message.data;
            renderTable(scrapedData);
        } else if (message.action === 'SCRAPING_FINISHED') {
            setScrapingState(false);
            statusText.textContent = 'Completed';
        }
    });

    function setScrapingState(isScraping) {
        startBtn.disabled = isScraping;
        stopBtn.disabled = !isScraping;
        if (isScraping) {
            statusIndicator.classList.remove('idle');
            statusIndicator.classList.add('active');
            statusText.textContent = 'Scraping in progress...';
        } else {
            statusIndicator.classList.remove('active');
            statusIndicator.classList.add('idle');
            statusText.textContent = 'Ready';
        }
    }

    function renderTable(data) {
        resultsTableBody.innerHTML = '';
        if (data.length === 0) {
            renderEmptyState();
            return;
        }

        data.forEach(item => {
            const tr = document.createElement('tr');
            
            // User cell
            const tdUser = document.createElement('td');
            if (item.userLink) {
                const a = document.createElement('a');
                a.href = item.userLink;
                a.target = '_blank';
                a.textContent = item.username || 'View User';
                // Add bio as title tooltip if available
                if (item.bio) a.title = item.bio;
                tdUser.appendChild(a);
            } else {
                tdUser.textContent = item.username || 'Unknown';
            }

            // Post Link cell
            const tdLink = document.createElement('td');
            if (item.postLink) {
                const a = document.createElement('a');
                a.href = item.postLink;
                a.target = '_blank';
                a.textContent = 'View Post';
                tdLink.appendChild(a);
            } else {
                tdLink.textContent = 'N/A';
            }

            // Details cell
            const tdDetails = document.createElement('td');
            tdDetails.textContent = item.details ? (item.details.substring(0, 30) + '...') : 'No details';

            tr.appendChild(tdUser);
            tr.appendChild(tdLink);
            tr.appendChild(tdDetails);
            resultsTableBody.appendChild(tr);
        });
    }

    function renderEmptyState() {
        resultsTableBody.innerHTML = '<tr><td colspan="3" class="empty-state">No data scraped yet. Enter a keyword and start!</td></tr>';
    }

    function exportToCSV(data) {
        const headers = ['Username', 'User Link', 'Bio', 'Post Link', 'Details', 'Company Link', 'History Count'];
        const csvRows = [];
        csvRows.push(headers.join(','));

        data.forEach(item => {
            const values = [
                `"${(item.username || '').replace(/"/g, '""')}"`,
                `"${(item.userLink || '').replace(/"/g, '""')}"`,
                `"${(item.bio || '').replace(/"/g, '""')}"`,
                `"${(item.postLink || '').replace(/"/g, '""')}"`,
                `"${(item.details || '').replace(/"/g, '""')}"`,
                `"${(item.companyLink || '').replace(/"/g, '""')}"`,
                item.history ? item.history.length : 0
            ];
            csvRows.push(values.join(','));
        });

        const csvContent = "data:text/csv;charset=utf-8," + csvRows.join('\n');
        const encodedUri = encodeURI(csvContent);
        const link = document.createElement("a");
        link.setAttribute("href", encodedUri);
        link.setAttribute("download", "scraped_social_data.csv");
        document.body.appendChild(link);
        link.click();
        document.body.removeChild(link);
    }
});

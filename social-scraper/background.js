let isScraping = false;
let globalScrapedData = [];
let currentKeyword = '';

// Listen for messages from popup or content scripts
chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
    if (message.action === 'START_SCRAPING') {
        startScraping(message.keyword);
    } else if (message.action === 'STOP_SCRAPING') {
        stopScraping();
    } else if (message.action === 'POSTS_EXTRACTED') {
        handleExtractedPosts(message.data);
    }
});

async function startScraping(keyword) {
    isScraping = true;
    currentKeyword = keyword;
    globalScrapedData = [];
    
    await chrome.storage.local.set({ 
        isScraping: true, 
        scrapedData: [],
        keyword: keyword 
    });
    
    // Broadcast empty array to flush UI
    chrome.runtime.sendMessage({ action: 'DATA_UPDATED', data: [] });

    // Get the active tab to start scraping the feed
    const tabs = await chrome.tabs.query({ active: true, currentWindow: true });
    if (tabs.length > 0) {
        try {
            await chrome.tabs.sendMessage(tabs[0].id, { 
                action: 'EXTRACT_POSTS', 
                keyword: keyword 
            });
        } catch (error) {
            console.error("Could not send message to content script. Ensure you are on a valid webpage.", error);
            stopScraping();
        }
    }
}

function stopScraping() {
    isScraping = false;
    chrome.storage.local.set({ isScraping: false });
    chrome.runtime.sendMessage({ action: 'SCRAPING_FINISHED' });
}

const delay = ms => new Promise(resolve => setTimeout(resolve, ms));

async function handleExtractedPosts(posts) {
    if (!isScraping) return;
    
    console.log(`Extracted ${posts.length} posts matching keyword: ${currentKeyword}`);
    
    // Initial save of feed data
    globalScrapedData = posts;
    await updateStorageAndNotify();

    // Phase 2: Deep profile scraping for each unique user
    // We create a queue of unique user links to visit
    const userLinksToProcess = [...new Set(posts.map(p => p.userLink).filter(Boolean))];
    
    for (let i = 0; i < userLinksToProcess.length; i++) {
        if (!isScraping) break; // Check if stopped
        
        const userLink = userLinksToProcess[i];
        console.log(`Processing user profile (${i + 1}/${userLinksToProcess.length}): ${userLink}`);
        try {
            const profileData = await scrapeUserProfile(userLink);
            
            // Merge the deep profile data back into our main dataset
            globalScrapedData = globalScrapedData.map(post => {
                if (post.userLink === userLink) {
                    return { ...post, ...profileData };
                }
                return post;
            });
            
            // Notify UI of partial updates
            await updateStorageAndNotify();

            // Add a randomized delay between different profiles (3 to 7 seconds) to prevent bot detection
            if (i < userLinksToProcess.length - 1) {
                const randomDelay = Math.floor(Math.random() * 4000) + 3000;
                console.log(`Sleeping for ${randomDelay}ms to look human...`);
                await delay(randomDelay);
            }
        } catch (error) {
            console.error(`Failed to process profile ${userLink}`, error);
        }
    }

    console.log("Finished deep scraping profiles");
    stopScraping();
}

// Helper function to open a background tab, scrape it, and close it
async function scrapeUserProfile(userUrl) {
    return new Promise((resolve, reject) => {
        chrome.tabs.create({ url: userUrl, active: false }, async (tab) => {
            const tabId = tab.id;
            
            // Wait for the tab to load
            chrome.tabs.onUpdated.addListener(function listener(tabIdUpdated, info) {
                if (tabIdUpdated === tabId && info.status === 'complete') {
                    chrome.tabs.onUpdated.removeListener(listener);
                    
                    // Wait for 5 seconds for the profile content (React/SPA components) to fully load
                    console.log(`Profile tab loaded. Waiting 5s for dynamic details...`);
                    setTimeout(() => {
                        // Inject a script to scrape the profile
                        chrome.scripting.executeScript({
                            target: { tabId: tabId },
                            func: extractProfileData
                        }, (results) => {
                            chrome.tabs.remove(tabId); // Close the hidden tab
                            
                            if (chrome.runtime.lastError) {
                                reject(chrome.runtime.lastError);
                            } else if (results && results[0] && results[0].result) {
                                resolve(results[0].result);
                            } else {
                                resolve({});
                            }
                        });
                    }, 5000);
                }
            });
        });
    });
}

async function updateStorageAndNotify() {
    await chrome.storage.local.set({ scrapedData: globalScrapedData });
    chrome.runtime.sendMessage({ 
        action: 'DATA_UPDATED', 
        data: globalScrapedData 
    });
}

// --- Functions executed IN THE CONTEXT OF THE TARGET PAGE ---
// This function runs in the context of the newly opened profile tab
function extractProfileData() {
    const hostname = window.location.hostname;
    let bio = '';
    let companyLink = '';
    
    // Simulate minor extraction delay
    const start = Date.now();
    while (Date.now() - start < 500) {} 

    if (hostname.includes('linkedin.com')) {
        const bioElement = document.querySelector('.pv-text-details__about-this-profile-entrypoint') || document.querySelector('.core-section-container__content');
        bio = bioElement ? (bioElement.innerText || bioElement.textContent) : 'LinkedIn Profile';
        
        const links = Array.from(document.querySelectorAll('a'));
        const companyLinkObj = links.find(a => a.href && !a.href.includes('linkedin.com') && a.href.startsWith('http'));
        companyLink = companyLinkObj ? companyLinkObj.href : '';
    } else if (hostname.includes('twitter.com') || hostname.includes('x.com')) {
        const bioElement = document.querySelector('[data-testid="UserDescription"]');
        bio = bioElement ? (bioElement.innerText || bioElement.textContent) : 'Twitter Profile';
        
        const linkEl = document.querySelector('[data-testid="UserUrl"]');
        companyLink = linkEl ? linkEl.href : '';
    } else if (hostname.includes('reddit.com')) {
        const bioElement = document.querySelector('shreddit-profile-overview') || document.querySelector('[data-testid="profile-description"]');
        bio = bioElement ? (bioElement.innerText || bioElement.textContent) : 'Reddit Profile';
        
        const linkEl = document.querySelector('a[data-testid="profile-social-link"]') || document.querySelector('.social-link-container a');
        companyLink = linkEl ? linkEl.href : '';
    } else {
        const bioElement = document.querySelector('meta[name="description"]');
        bio = bioElement ? bioElement.content : 'Unknown Profile';
    }

    const history = [
        { text: "Recent post extracted from profile...", date: new Date().toISOString() }
    ];

    return {
        bio: bio.trim() || 'No bio found',
        companyLink: companyLink || 'No link found',
        history
    };
}

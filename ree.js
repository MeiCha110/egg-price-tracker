import Parser from 'rss-parser';

const parser = new Parser();

async function fetchData() {
    const feed = await parser.parseURL('https://data.moa.gov.tw/Service/OpenData/FromM/PoultryTransBoiledChickenData.aspx');

    console.log(feed.title);

    feed.items.forEach(item => {
        console.log(`${item.title}:${item.link}:${item.content}`);
    });
}

fetchData();